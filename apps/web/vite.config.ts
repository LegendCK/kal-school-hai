// Vite config for the web app (TD-08). In development, `/v1/*` is proxied to the local backend
// (`npm run dev:server`, 127.0.0.1:8787 by default) so the app uses the same-origin `/v1` base it will use behind
// CloudFront (TD-10). Override the target with KSH_API_TARGET (a local address only).
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

export const DEFAULT_API_TARGET = 'http://127.0.0.1:8787';

/** The proxy target must stay on this machine: the dev setup never forwards requests to a remote API. */
export function apiTarget(env: Record<string, string | undefined> = process.env): string {
  const t = env.KSH_API_TARGET ?? DEFAULT_API_TARGET;
  const host = new URL(t).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') throw new Error(`KSH_API_TARGET must be a local address, got ${host}`);
  return t;
}

/**
 * `@ksh/shared` modules only define schemas, enums and pure functions. Telling the bundler so (for this web build
 * only; the shared package is unchanged) lets it drop the shared modules a page does not import through the barrel,
 * which keeps the result schemas out of the initial bundle.
 */
export function sharedIsPure(): Plugin {
  return {
    name: 'ksh-shared-is-pure',
    transform(code, id) {
      return /[\\/]packages[\\/]shared[\\/]src[\\/]/.test(id) ? { code, map: null, moduleSideEffects: false } : null;
    },
  };
}

/** A local http origin (127.0.0.1 or localhost), without a path; anything else is refused. */
function localOnly(value: string, name: string): string {
  const u = new URL(value);
  if (u.protocol !== 'http:' || (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost')) throw new Error(`${name} must be a local http address, got ${value}`);
  return u.origin;
}

/**
 * The deployed Content-Security-Policy (template.yaml SecurityHeadersPolicy), for the local production preview. The
 * only difference is the one upload origin in `connect-src`: deployed, the browser PUTs to the S3 bucket; locally, to
 * the dev server's `/local-uploads` stand-in (KSH_UPLOAD_ORIGIN, default the dev server, a local address only). A
 * test keeps the two in step (tests/m7/csp.test.ts).
 */
export function localCsp(env: Record<string, string | undefined> = process.env): string {
  const upload = localOnly(env.KSH_UPLOAD_ORIGIN ?? DEFAULT_API_TARGET, 'KSH_UPLOAD_ORIGIN');
  return `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self' ${upload}; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`;
}

const proxy = () => ({ '/v1': { target: apiTarget(), changeOrigin: false }, '/local-uploads': { target: apiTarget(), changeOrigin: false } });

export default defineConfig({
  plugins: [react(), tailwindcss(), sharedIsPure()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // `/local-uploads` is the local backend's stand-in for the S3 presigned upload (`npm run dev:server:web`).
    proxy: proxy(),
  },
  // `npm run preview -w @ksh/web`: the production build behind the deployed security headers (M7, SEC-02).
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
    proxy: proxy(),
    headers: {
      'Content-Security-Policy': localCsp(),
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
    },
  },
  build: { outDir: 'dist', sourcemap: false },
});
