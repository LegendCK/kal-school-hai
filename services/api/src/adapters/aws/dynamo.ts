import { DeleteCommand, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { isVerdictEligible, type IndexMeta, type OcrProviderId, type OfficialOrder, type ProcessingStatus, type Review, type VerificationRecord, type VerificationResult } from '@ksh/shared';
import { contentHash, revKey } from '../canonical.js';
import { ConditionFailed, type OpsRepository, type OrderRepository, type StoredOrder, type VerificationRepository } from '../ports.js';

/** DynamoDB adapters (DATABASE_SCHEMA 4-6). The client is injected; the region comes from the SDK environment. */

const isCondition = (e: unknown) => {
  const name = (e as { name?: string })?.name;
  return name === 'ConditionalCheckFailedException' || name === 'TransactionCanceledException';
};

type OrderItem = StoredOrder & { pk: string; sk: string; gsi1pk?: string; gsi1sk?: string; orderId: string; districtCode: string; status: string; evidenceTier: string; synthetic: boolean };

const toStored = (i: Record<string, unknown>): StoredOrder => {
  const { order, revision, contentHash: h, verdictEligible, createdAt, updatedAt } = i as unknown as OrderItem;
  return { order, revision, contentHash: h, verdictEligible, createdAt, updatedAt };
};

export class DynamoOrderRepository implements OrderRepository {
  constructor(private readonly doc: DynamoDBDocumentClient, private readonly table: string) {}

  async listByDistrict(districtCode: string): Promise<StoredOrder[]> {
    const out: StoredOrder[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const r = await this.doc.send(
        new QueryCommand({
          TableName: this.table,
          IndexName: 'gsi1',
          KeyConditionExpression: 'gsi1pk = :d',
          ExpressionAttributeValues: { ':d': `DISTRICT#${districtCode}` },
          ExclusiveStartKey,
        }),
      );
      out.push(...(r.Items ?? []).map(toStored));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  }

  async get(orderId: string): Promise<StoredOrder | null> {
    const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: { pk: `ORDER#${orderId}`, sk: 'CURRENT' } }));
    return r.Item ? toStored(r.Item) : null;
  }

  async history(orderId: string): Promise<StoredOrder[]> {
    const r = await this.doc.send(
      new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: 'pk = :p AND begins_with(sk, :r)',
        ExpressionAttributeValues: { ':p': `ORDER#${orderId}`, ':r': 'REV#' },
      }),
    );
    return (r.Items ?? []).map(toStored);
  }

  async put(order: OfficialOrder, expectedRevision: number, opts: { stage: 'dev' | 'prod' | 'test'; now: string }) {
    const current = await this.get(order.orderId);
    if ((current?.revision ?? 0) !== expectedRevision) throw new ConditionFailed('REVISION_MISMATCH');
    const hash = contentHash(order);
    if (current && current.contentHash === hash) return { revision: current.revision, changed: false };
    const revision = expectedRevision + 1;
    const base = {
      pk: `ORDER#${order.orderId}`,
      orderId: order.orderId,
      districtCode: order.districtCode,
      status: order.status,
      evidenceTier: order.evidenceTier,
      synthetic: order.synthetic,
      verdictEligible: isVerdictEligible(order, { stage: opts.stage }),
      revision,
      contentHash: hash,
      createdAt: current?.createdAt ?? opts.now,
      updatedAt: opts.now,
      order,
    };
    try {
      await this.doc.send(
        new TransactWriteCommand({
          TransactItems: [
            { Put: { TableName: this.table, Item: { ...base, sk: revKey(revision) }, ConditionExpression: 'attribute_not_exists(pk)' } },
            {
              Put: {
                TableName: this.table,
                Item: { ...base, sk: 'CURRENT', gsi1pk: `DISTRICT#${order.districtCode}`, gsi1sk: `ISSUE#${order.issueDate}#${order.orderId}` },
                ConditionExpression: expectedRevision === 0 ? 'attribute_not_exists(pk)' : 'revision = :r',
                ...(expectedRevision === 0 ? {} : { ExpressionAttributeValues: { ':r': expectedRevision } }),
              },
            },
          ],
        }),
      );
    } catch (e) {
      if (isCondition(e)) throw new ConditionFailed('REVISION_MISMATCH');
      throw e;
    }
    return { revision, changed: true };
  }
}

export class DynamoVerificationRepository implements VerificationRepository {
  constructor(private readonly doc: DynamoDBDocumentClient, private readonly table: string) {}

  async create(v: VerificationRecord, clientRequestId: string) {
    const nowSec = Math.floor(Date.parse(v.createdAt) / 1000);
    try {
      await this.doc.send(
        new TransactWriteCommand({
          TransactItems: [
            { Put: { TableName: this.table, Item: { pk: `VER#${v.verificationId}`, sk: 'V', ...v }, ConditionExpression: 'attribute_not_exists(pk)' } },
            {
              Put: {
                TableName: this.table,
                Item: { pk: `IDEM#${clientRequestId}`, sk: 'I', verificationId: v.verificationId, expiresAt: nowSec + 86_400 },
                ConditionExpression: 'attribute_not_exists(pk)',
              },
            },
          ],
        }),
      );
      return { verificationId: v.verificationId, created: true };
    } catch (e) {
      if (!isCondition(e)) throw e;
      const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: { pk: `IDEM#${clientRequestId}`, sk: 'I' }, ConsistentRead: true }));
      if (r.Item?.verificationId) return { verificationId: r.Item.verificationId as string, created: false };
      throw new ConditionFailed('verification exists');
    }
  }

  async get(id: string, now: Date) {
    const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: { pk: `VER#${id}`, sk: 'V' }, ConsistentRead: true }));
    if (!r.Item || (r.Item.expiresAt as number) * 1000 <= now.getTime()) return null;
    const { pk: _pk, sk: _sk, ...rest } = r.Item;
    return rest as VerificationRecord;
  }

  async markWorkerStarted(id: string, w: { lambdaRequestId: string; startedAt: string; region: string; runtime: string; ocrProvider: OcrProviderId }) {
    try {
      await this.doc.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { pk: `VER#${id}`, sk: 'V' },
          ConditionExpression: '#s = :queued',
          UpdateExpression: 'SET #s = :running, attempts = attempts + :one, startedAt = :t, updatedAt = :t, #p = :p',
          ExpressionAttributeNames: { '#s': 'status', '#p': 'processing' },
          ExpressionAttributeValues: {
            ':queued': 'QUEUED',
            ':running': 'OCR_RUNNING',
            ':one': 1,
            ':t': w.startedAt,
            ':p': {
              region: w.region,
              runtime: w.runtime,
              ocrProvider: w.ocrProvider,
              lambdaRequestId: w.lambdaRequestId,
              attempts: [{ lambdaRequestId: w.lambdaRequestId, startedAt: w.startedAt }],
            },
          },
        }),
      );
    } catch (e) {
      if (isCondition(e)) throw new ConditionFailed('not QUEUED');
      throw e;
    }
  }

  async transition(id: string, from: ProcessingStatus, to: ProcessingStatus, patch: Partial<VerificationRecord> = {}) {
    await this.update(id, '#s = :from', { ...patch, status: to }, { ':from': from });
  }

  async complete(id: string, result: VerificationResult, patch: Partial<VerificationRecord> = {}) {
    await this.update(id, 'NOT #s IN (:c, :f)', { ...patch, status: 'COMPLETE', result }, { ':c': 'COMPLETE', ':f': 'FAILED' });
  }

  private async update(id: string, condition: string, set: Record<string, unknown>, condValues: Record<string, unknown>) {
    const names: Record<string, string> = { '#s': 'status' };
    const values: Record<string, unknown> = { ...condValues };
    const parts = Object.entries(set).map(([k, v], i) => {
      names[`#k${i}`] = k;
      values[`:v${i}`] = v;
      return `#k${i} = :v${i}`;
    });
    try {
      await this.doc.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { pk: `VER#${id}`, sk: 'V' },
          ConditionExpression: condition,
          UpdateExpression: `SET ${parts.join(', ')}`,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
        }),
      );
    } catch (e) {
      if (isCondition(e)) throw new ConditionFailed(condition);
      throw e;
    }
  }

  async putReview(id: string, review: Review) {
    await this.update(id, '#s = :done', { review, updatedAt: review.updatedAt }, { ':done': 'COMPLETE' });
  }

  async delete(id: string) {
    await this.doc.send(new DeleteCommand({ TableName: this.table, Key: { pk: `VER#${id}`, sk: 'V' } }));
  }
}

export class DynamoOpsRepository implements OpsRepository {
  constructor(private readonly doc: DynamoDBDocumentClient, private readonly table: string, private readonly nowSec: () => number = () => Math.floor(Date.now() / 1000)) {}

  private async bump(pk: string, ttlSec: number): Promise<number> {
    const r = await this.doc.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { pk, sk: 'C' },
        UpdateExpression: 'ADD #c :one SET expiresAt = if_not_exists(expiresAt, :exp)',
        ExpressionAttributeNames: { '#c': 'count' },
        ExpressionAttributeValues: { ':one': 1, ':exp': this.nowSec() + ttlSec },
        ReturnValues: 'UPDATED_NEW',
      }),
    );
    return Number(r.Attributes?.count ?? 0);
  }

  incrementIpHour(ipHash: string, hourKey: string) {
    return this.bump(`RL#${ipHash}#${hourKey}`, 2 * 3600);
  }
  incrementDaily(dateKey: string) {
    return this.bump(`CAP#${dateKey}`, 3 * 86_400);
  }
  async getDaily(dateKey: string): Promise<number> {
    const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: { pk: `CAP#${dateKey}`, sk: 'C' }, ConsistentRead: true }));
    return Number(r.Item?.count ?? 0);
  }

  async audit(rec: Parameters<OpsRepository['audit']>[0]) {
    await this.doc.send(
      new PutCommand({
        TableName: this.table,
        Item: { pk: `AUDIT#${rec.at.slice(0, 7).replace('-', '')}`, sk: `${rec.at}#${rec.requestId}`, ...rec },
        ConditionExpression: 'attribute_not_exists(pk)',
      }),
    );
  }

  async getIndexMeta(code: string): Promise<IndexMeta | null> {
    const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: { pk: `INDEX#${code}`, sk: 'META' } }));
    if (!r.Item) return null;
    const { indexedAt, orderCount, verdictEligibleCount, corpusRevision } = r.Item as IndexMeta;
    return { indexedAt, orderCount, verdictEligibleCount, corpusRevision };
  }

  async putIndexMeta(code: string, meta: IndexMeta & { publishedBy: string }) {
    await this.doc.send(new PutCommand({ TableName: this.table, Item: { pk: `INDEX#${code}`, sk: 'META', ...meta } }));
  }
}
