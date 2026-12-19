// Local-test AWS safety net (library; importing it has no side effects). tests/setup/preload.mjs applies it to every
// Vitest worker through `node --import`, before Vitest or any test module loads.
// Plain JavaScript on purpose: it runs outside Vitest's module graph (see vitest.config.ts for why).
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const CREDENTIAL_VARS = [
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AWS_SECURITY_TOKEN',
  'AWS_CREDENTIAL_EXPIRATION',
  'AWS_PROFILE',
  'AWS_DEFAULT_PROFILE',
  'AWS_ROLE_ARN',
  'AWS_ROLE_SESSION_NAME',
  'AWS_WEB_IDENTITY_TOKEN_FILE',
  'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI',
  'AWS_CONTAINER_CREDENTIALS_FULL_URI',
  'AWS_CONTAINER_AUTHORIZATION_TOKEN',
  'AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE',
  'AWS_SDK_LOAD_CONFIG',
  'KSH_ALLOW_LIVE_AWS',
];

export const MISSING_AWS_FILE = join(tmpdir(), 'ksh-no-live-aws', 'does-not-exist');
export const BLOCKED_CODE = 'KSH_LIVE_AWS_BLOCKED';

/**
 * No inherited credentials: credential/profile variables are removed, the shared config and credentials files point
 * at a path that does not exist (so an `aws login` profile is invisible), and EC2/ECS metadata discovery is disabled.
 */
export function scrubAwsEnvironment(env = process.env) {
  for (const v of CREDENTIAL_VARS) delete env[v];
  env.AWS_CONFIG_FILE = MISSING_AWS_FILE;
  env.AWS_SHARED_CREDENTIALS_FILE = MISSING_AWS_FILE;
  env.AWS_EC2_METADATA_DISABLED = 'true';
}

const AWS_HOST = /(^|\.)(amazonaws\.com|amazonaws\.com\.cn|api\.aws|aws\.amazon\.com|amazontrust\.com)\.?$/i;
const METADATA_HOST = /^(169\.254\.169\.254|169\.254\.170\.2|fd00:ec2::254|\[fd00:ec2::254\])$/i;

/** @param {string} host */
export const isAwsHost = (host) => AWS_HOST.test(host) || METADATA_HOST.test(host);

// One state per process, shared by the preload and by any test that imports this file through Vitest.
const STATE = Symbol.for('ksh.noLiveAws');
/** @type {{ attempts: string[]; installed: boolean; expecting: number }} */
const state = (globalThis[STATE] ??= { attempts: [], installed: false, expecting: 0 });

export const tripwireInstalled = () => state.installed;

/** @param {unknown[]} args */
const hostOf = (args) => {
  // net.connect() passes normalised args ([options, cb]); a direct socket.connect() takes options or (port, host).
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first && typeof first === 'object') return [first.host, first.hostname, first.servername].find((h) => typeof h === 'string');
  return typeof args[1] === 'string' ? args[1] : undefined;
};

/**
 * Network tripwire: a TCP/TLS connection to an AWS endpoint or a metadata address is refused before DNS and
 * recorded. Unless a test declared it with expectBlocked(), the attempt also raises an unhandled error, which Vitest
 * reports as a failed run even when the SDK swallowed the socket error.
 */
export function installTripwire() {
  if (state.installed) return;
  state.installed = true;
  const original = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    const host = hostOf(args);
    if (host && isAwsHost(host)) {
      state.attempts.push(host);
      const err = Object.assign(new Error(`Blocked a live AWS connection to ${host} from a local test`), { code: BLOCKED_CODE });
      process.nextTick(() => this.destroy(err));
      if (state.expecting === 0) {
        setImmediate(() => {
          throw new Error(`Unintended live AWS network request during local tests: ${host}`);
        });
      }
      return this;
    }
    return original.apply(this, args);
  };
}

/**
 * Runs fn while the tripwire is expected to fire; returns fn's result and the hosts blocked meanwhile.
 * @template T
 * @param {() => Promise<T>} fn
 */
export async function expectBlocked(fn) {
  state.attempts.splice(0);
  state.expecting++;
  try {
    const result = await fn();
    return { result, blocked: state.attempts.splice(0) };
  } finally {
    state.expecting--;
  }
}
