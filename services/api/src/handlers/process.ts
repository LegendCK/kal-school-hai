// Lambda entry: process (BACKEND 2). Asynchronous invoke with `{verificationId}`; runs the existing pipeline.
import { createAwsRuntime } from '../adapters/aws/wiring.js';
import { loadConfig } from '../config.js';
import { createProcessHandler, jsonLineLog, once } from './lambda.js';

const runtime = once(async () => createAwsRuntime(loadConfig(), { log: jsonLineLog }));

export const handler = createProcessHandler(runtime, jsonLineLog);
