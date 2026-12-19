// M3 test helpers: a tiny deterministic PDF writer (Helvetica, ASCII text) and a one-call engine run.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractRules, verify } from '@ksh/engine';
import type { OcrDocument, OfficialOrder, Query } from '@ksh/shared';
import { A, B, ROOT, meta } from '../helpers.js';

export const ASSETS = join(ROOT, 'tests/m3/assets');

/** Lines of a reconstructed text fixture, without comments and blank lines. */
export function fixtureLines(file: string): string[] {
  return readFileSync(join(ROOT, 'tests/reconstructed', file), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.startsWith('#'));
}

const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);

/**
 * Builds a valid PDF with one page per entry; each page shows its lines top to bottom in 8 pt Helvetica.
 * An empty array gives a page with no text (a "scanned" page as far as the text layer is concerned).
 */
export function makePdf(pages: readonly (readonly string[])[], size: [number, number] = [842, 595]): Uint8Array {
  const objs: string[] = [];
  const add = (body: string) => objs.push(body); // returns the 1-based object number
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('PAGES');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const kids: number[] = [];
  for (const lines of pages) {
    const ops = lines.map((l, i) => `BT /F1 8 Tf 40 ${size[1] - 50 - i * 14} Td (${esc(l)}) Tj ET`).join('\n');
    const content = add(`<< /Length ${Buffer.byteLength(ops, 'latin1')} >>\nstream\n${ops}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size[0]} ${size[1]}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R >>`));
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
  return new Uint8Array(Buffer.from(out, 'latin1'));
}

/** Rule extraction plus verify() for an OcrDocument, as the worker will do it (M4). Index: Fixtures A and B unless given. */
export function runEngine(ocr: OcrDocument, query: Query, orders: OfficialOrder[] = [A(), B()]) {
  const x = extractRules(ocr);
  const result = verify({
    extraction: x.document,
    ocr: { provider: ocr.provider, meanConfidence: ocr.meanConfidence, textChars: x.textChars, alnumRatio: x.alnumRatio, pages: ocr.pages.length },
    query,
    index: { orders, meta: meta(query.targetDate, orders) },
    today: query.targetDate,
    now: `${query.targetDate}T06:00:00.000Z`,
    config: { stage: 'test' },
  });
  return { x, result };
}

/** The reconstructed-text OcrDocument used by the golden tests (provider fixture, no confidence). */
export function fixtureOcr(file: string): OcrDocument {
  return {
    schemaVersion: '1',
    provider: 'fixture',
    providerVersion: 'reconstructed-text',
    createdAt: '2026-12-19T00:00:00Z',
    meanConfidence: null,
    pages: [
      {
        page: 1,
        widthPx: null,
        heightPx: null,
        lines: fixtureLines(file).map((text, i) => ({ lineId: `p1-l${String(i + 1).padStart(2, '0')}`, text, confidence: null, bbox: null })),
      },
    ],
  };
}
