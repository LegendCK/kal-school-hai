// Lambda entry: admin-api (BACKEND 2; API Gateway AWS_IAM authorizer). Serves only `/v1/admin/*`. Admin endpoints
// #16-#20 are P1 and not built yet, so every request answers 404; `corpus:publish` is the only writer until then.
import { createAwsRuntime } from '../adapters/aws/wiring.js';
import { loadConfig } from '../config.js';
import { createHttpHandler, jsonLineLog, once } from './lambda.js';

const runtime = once(async () => {
  const config = loadConfig();
  const rt = await createAwsRuntime(config, { log: jsonLineLog });
  return { ...rt, region: config.AWS_REGION ?? null, runtime: config.AWS_EXECUTION_ENV ?? `node-${process.version}` };
});

export const handler = createHttpHandler(runtime, (path) => path.startsWith('/v1/admin/'), jsonLineLog);
