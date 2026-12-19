// M5 slice 2: the dev proxy sends `/v1` only to the local backend (dev server), never to a remote API.
import { describe, expect, it } from 'vitest';
import config, { DEFAULT_API_TARGET, apiTarget } from '../../apps/web/vite.config.js';

describe('web dev proxy', () => {
  it('proxies /v1 and the local upload stand-in to the local dev server by default', () => {
    expect(DEFAULT_API_TARGET).toBe('http://127.0.0.1:8787');
    expect(apiTarget({})).toBe(DEFAULT_API_TARGET);
    const proxy = (config as { server?: { proxy?: Record<string, { target: string }> } }).server?.proxy;
    expect(Object.keys(proxy ?? {})).toEqual(['/v1', '/local-uploads']);
    for (const p of Object.values(proxy ?? {})) expect(p.target).toMatch(/^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
  });
  it('accepts another local port', () => {
    expect(apiTarget({ KSH_API_TARGET: 'http://localhost:9999' })).toBe('http://localhost:9999');
  });
  it.each(['https://abc123.execute-api.ap-south-1.amazonaws.com', 'https://d111111abcdef8.cloudfront.net', 'http://192.168.1.5:8787'])('refuses a non-local target %s', (t) => {
    expect(() => apiTarget({ KSH_API_TARGET: t })).toThrow(/must be a local address/);
  });
  it('the dev server listens on 127.0.0.1 only', () => {
    expect((config as { server?: { host?: string } }).server?.host).toBe('127.0.0.1');
  });
});
