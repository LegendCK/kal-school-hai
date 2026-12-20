import { join } from 'node:path';

export const ROOT = join(import.meta.dirname, '..', '..');
export const API = 'http://127.0.0.1:3000';
export const LAMBDA_LOG = join(ROOT, '.ksh-localdev', 'logs', 'lambda.log');
export const MARK = join(ROOT, 'e2e', '.results-modeb-start.json');
