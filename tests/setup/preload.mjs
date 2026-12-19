// Preloaded into every Vitest worker (vitest.config.ts: execArgv --import) before anything else runs:
// local tests start with no AWS credentials, no metadata discovery and AWS endpoints unreachable.
import { installTripwire, scrubAwsEnvironment } from './tripwire.mjs';

scrubAwsEnvironment();
installTripwire();
