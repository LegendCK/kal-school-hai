// Shared e2e helpers. The PDF writer repeats the tiny deterministic one in tests/m3/helpers.ts (Helvetica, ASCII),
// kept separate so the browser tests import no engine code.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { FORBIDDEN } from '../tests/lint/forbidden.js';

export const ROOT = join(import.meta.dirname, '..');

export function fixtureLines(file: string): string[] {
  return readFileSync(join(ROOT, 'tests/reconstructed', file), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.startsWith('#'));
}

const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);

export function makePdf(pages: readonly (readonly string[])[], size: [number, number] = [842, 595]): Buffer {
  const objs: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', 'PAGES', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  const kids: number[] = [];
  for (const lines of pages) {
    const ops = lines.map((l, i) => `BT /F1 8 Tf 40 ${size[1] - 50 - i * 14} Td (${esc(l)}) Tj ET`).join('\n');
    objs.push(`<< /Length ${Buffer.byteLength(ops, 'latin1')} >>\nstream\n${ops}\nendstream`);
    const content = objs.length;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size[0]} ${size[1]}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R >>`);
    kids.push(objs.length);
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** The visible text of the page never contains a forbidden claim (TESTING 9) or "live". */
export async function expectNoForbiddenWording(page: Page) {
  const text = await page.locator('body').innerText();
  for (const re of [...FORBIDDEN, /\blive\b/i]) expect(text, String(re)).not.toMatch(re);
}

/** Runs one of the "Try a sample" samples from /check and waits for its result view. */
export async function runSample(page: Page, title: string) {
  await page.goto('/check');
  await page.getByRole('button', { name: `Run this sample: ${title}` }).click();
  await expect(page).toHaveURL(/\/check\/ver_[A-Za-z0-9_-]{22}$/);
  await expect(page.getByTestId('result-view')).toBeVisible({ timeout: 90_000 });
}

/** Counts GET .../status requests from now on. */
export function countStatusRequests(page: Page) {
  const seen = { n: 0 };
  page.on('request', (r) => {
    if (r.method() === 'GET' && /\/v1\/verifications\/[^/]+\/status$/.test(new URL(r.url()).pathname)) seen.n++;
  });
  return seen;
}

/** Picks a class or school type the way a person does: by clicking its visible label (the radio itself is hidden). */
export async function choose(page: Page, name: string | RegExp) {
  const label = page.locator('label').filter({ has: page.getByRole('radio', { name }) });
  await label.click();
  await expect(page.getByRole('radio', { name })).toBeChecked();
}
