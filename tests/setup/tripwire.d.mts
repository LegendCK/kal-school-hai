// Types for tripwire.mjs (plain JavaScript so that Node can preload it with --import).
export declare const CREDENTIAL_VARS: readonly string[];
export declare const MISSING_AWS_FILE: string;
export declare const BLOCKED_CODE: 'KSH_LIVE_AWS_BLOCKED';
export declare function scrubAwsEnvironment(env?: NodeJS.ProcessEnv): void;
export declare function isAwsHost(host: string): boolean;
export declare function tripwireInstalled(): boolean;
export declare function installTripwire(): void;
export declare function expectBlocked<T>(fn: () => Promise<T>): Promise<{ result: T; blocked: string[] }>;
