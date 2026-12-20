import { DeleteCommand, GetCommand, PutCommand, UpdateCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { UploadRecord } from '@ksh/shared';
import { ConditionFailed, type UploadRepository } from '../ports.js';

/**
 * Upload tickets in the `verifications` table (DATABASE_SCHEMA 5.1): `pk = UPL#<uploadId>`, `sk = U`, TTL `expiresAt`.
 * Same behaviour as MemoryUploadRepository: a duplicate id is refused, an expired ticket reads as absent, and
 * `markUsed` succeeds once (conditional update on `usedBy`).
 */
const isCondition = (e: unknown) => (e as { name?: string })?.name === 'ConditionalCheckFailedException';
const key = (uploadId: string) => ({ pk: `UPL#${uploadId}`, sk: 'U' });

export class DynamoUploadRepository implements UploadRepository {
  constructor(private readonly doc: DynamoDBDocumentClient, private readonly table: string) {}

  async put(u: UploadRecord): Promise<void> {
    try {
      await this.doc.send(new PutCommand({ TableName: this.table, Item: { ...key(u.uploadId), ...u }, ConditionExpression: 'attribute_not_exists(pk)' }));
    } catch (e) {
      if (isCondition(e)) throw new ConditionFailed('upload exists');
      throw e;
    }
  }

  async get(uploadId: string, now: Date): Promise<UploadRecord | null> {
    const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: key(uploadId), ConsistentRead: true }));
    // DynamoDB TTL deletes late, so expiry is checked on read as well.
    if (!r.Item || (r.Item.expiresAt as number) * 1000 <= now.getTime()) return null;
    const { pk: _pk, sk: _sk, ...rest } = r.Item;
    return rest as UploadRecord;
  }

  async delete(uploadId: string): Promise<void> {
    await this.doc.send(new DeleteCommand({ TableName: this.table, Key: key(uploadId) }));
  }

  async markUsed(uploadId: string, verificationId: string): Promise<void> {
    try {
      await this.doc.send(
        new UpdateCommand({
          TableName: this.table,
          Key: key(uploadId),
          UpdateExpression: 'SET usedBy = :v',
          ConditionExpression: 'attribute_exists(pk) AND (attribute_not_exists(usedBy) OR usedBy = :none)',
          ExpressionAttributeValues: { ':v': verificationId, ':none': null },
        }),
      );
    } catch (e) {
      if (isCondition(e)) throw new ConditionFailed('upload missing or already used');
      throw e;
    }
  }
}
