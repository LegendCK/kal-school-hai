// Imported first by main.tsx, before any schema module is evaluated. The deployed Content-Security-Policy has no
// 'unsafe-eval', so Zod's optional compiled fast path (probed with `Function('')`) can never run in the browser: the probe
// fails, Zod uses its plain parser, and the browser files a CSP violation report on every page load. Turning the fast
// path off picks the same plain parser up front, so parsing behaves the same and nothing tries eval (M7, SEC-02).
import { z } from 'zod';

z.config({ jitless: true });
