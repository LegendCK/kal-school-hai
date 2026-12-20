import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const ordersDir = join(root, 'corpus', 'orders');
const files = (await readdir(ordersDir))
  .filter((f) => f.endsWith('.json'))
  .sort();

if (!files.length) throw new Error('No corpus order JSON files found.');

const orders = await Promise.all(files.map(async (file) =>
  JSON.parse(await readFile(join(ordersDir, file), 'utf8'))
));

const ids = new Set<string>();
for (const order of orders) {
  if (!order.orderId || !order.districtCode) {
    throw new Error('Order missing orderId or districtCode');
  }
  if (ids.has(order.orderId)) throw new Error(`Duplicate orderId: ${order.orderId}`);
  ids.add(order.orderId);
}

console.log(`Corpus files: ${files.length}`);
for (const order of orders) {
  console.log(`- ${order.orderId} | ${order.districtCode} | ${order.status}`);
}

if (!process.argv.includes('--execute')) {
  console.log('\nDRY RUN ONLY. No AWS writes performed.');
  console.log('Run with --execute to publish to DynamoDB.');
  process.exit(0);
}

const stage = process.env.STAGE ?? 'dev';
const table = process.env.ORDERS_TABLE;
if (!['dev', 'prod'].includes(stage)) throw new Error('STAGE must be dev or prod');
if (!table) throw new Error('ORDERS_TABLE environment variable is required');

const [{ DynamoDBClient }, { DynamoDBDocumentClient }, adapter] = await Promise.all([
  import('@aws-sdk/client-dynamodb'),
  import('@aws-sdk/lib-dynamodb'),
  import('../services/api/src/adapters/aws/dynamo.js'),
]);

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const repo = new adapter.DynamoOrderRepository(doc, table);
const now = new Date().toISOString();

for (const order of orders) {
  const current = await repo.get(order.orderId);
  const result = await repo.put(order, current?.revision ?? 0, {
    stage: stage as 'dev' | 'prod',
    now,
  });
  console.log(`${result.changed ? 'PUBLISHED' : 'UNCHANGED'} ${order.orderId} revision=${result.revision}`);
}

console.log('Corpus publish finished.');
