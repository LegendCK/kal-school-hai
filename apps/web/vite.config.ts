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

export default defineConfig({
  plugins: [react(), tailwindcss(), sharedIsPure()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // `/local-uploads` is the local backend's stand-in for the S3 presigned upload (`npm run dev:server:web`).
    proxy: { '/v1': { target: apiTarget(), changeOrigin: false }, '/local-uploads': { target: apiTarget(), changeOrigin: false } },
  },
  build: { outDir: 'dist', sourcemap: false },
});
