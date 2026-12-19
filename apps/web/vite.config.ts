// Vite config for the web app (TD-08). In development, `/v1/*` is proxied to the local backend
// (`npm run dev:server`, 127.0.0.1:8787 by default) so the app uses the same-origin `/v1` base it will use behind
// CloudFront (TD-10). Override the target with KSH_API_TARGET (a local address only).
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export const DEFAULT_API_TARGET = 'http://127.0.0.1:8787';

/** The proxy target must stay on this machine: the dev setup never forwards requests to a remote API. */
export function apiTarget(env: Record<string, string | undefined> = process.env): string {
  const t = env.KSH_API_TARGET ?? DEFAULT_API_TARGET;
  const host = new URL(t).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') throw new Error(`KSH_API_TARGET must be a local address, got ${host}`);
  return t;
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/v1': { target: apiTarget(), changeOrigin: false } },
  },
  build: { outDir: 'dist', sourcemap: false },
});
