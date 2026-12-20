// Lambda entry: public-api (BACKEND 2). Anonymous routes of API_SPECIFICATION 2 (#1-#15b); never `/v1/admin/*`.
import { createAwsRuntime } from '../adapters/aws/wiring.js';
import { loadConfig } from '../config.js';
import { createHttpHandler, jsonLineLog, once } from './lambda.js';

const runtime = once(async () => {
  const config = loadConfig();
  const rt = await createAwsRuntime(config, { log: jsonLineLog });
  return { ...rt, region: config.AWS_REGION ?? null, runtime: config.AWS_EXECUTION_ENV ?? `node-${process.version}` };
});

export const handler = createHttpHandler(runtime, (path) => !path.startsWith('/v1/admin/') && path !== '/v1/admin', jsonLineLog);
