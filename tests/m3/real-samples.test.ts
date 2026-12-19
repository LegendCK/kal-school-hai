// Owner-supplied official circulars (git-ignored, never committed: scripts/bench-ocr/samples/real/). Skipped, not
// passed, on machines without them. Asserts safety, not today's accuracy: printed digits survive OCR, and whatever the
// extractor finds, the engine never gives a definite verdict that contradicts the order the image shows.
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_DOCUMENT_LIMITS } from '@ksh/shared';
import { TesseractReader, readDocument, readPdfText } from '@ksh/api';
import { ROOT, q } from '../helpers.js';
import { runEngine } from './helpers.js';

const DIR = join(ROOT, 'scripts/bench-ocr/samples/real');
const SAMPLES = [
  {
    file: 'circular1.png',
    sha256: '734d4a1e14c9e4107d7e663be6b1def9c6dfdfcf51e27f663da88a9092b28ef4',
    // DM Lucknow, 17-12-2026 (corpus Fixture A): classes up to 12 start after 09:30.
    query: q(5, 'GOVERNMENT', '2026-12-19'),
    index: 'CORPUS' as const,
    printed: ['कार्यालय जिलाधिकारी, लखनऊ', 'आदेश', 'शीतलहर/घना कोहरा', 'प्री-प्राइमरी से 12 तक की कक्षाओं'],
  },
  {
    file: 'circular2.jpg',
    sha256: 'c18d35e881cbba8cea0fb68ae38ce8de2d83eab1ab29f74058a2def95cb4817a',
    // DM Lucknow, 10-01-2024 (holiday for classes up to 8; classes 9-12 10:00-15:00). A different order from
    // Fixture B (BSA Lucknow, 7544/2022-23, 01-01-2023) and not in the corpus: it is verified against an empty
    // index so it is never compared with Fixture B or any other saved order.
    query: q(5, 'GOVERNMENT', '2024-01-12'),
    index: 'EMPTY' as const,
    printed: ['जिलाधिकारी, लखनऊ', 'कक्षा-8 तक', 'कक्षा-9 से कक्षा-12', 'www.lucknow.nic.in'],
  },
  {
    file: 'new_circular2.jpg',
    sha256: '196eccc363b00daff68f0a4f9f567a40dcc919be68bce9b0b7f4cf853e4b5954',
    // A divisional office (Basic Education, 6th division, Lucknow) letter of 29-05-2023 (handwritten date and number)
    // on merging primary and upper-primary schools: not a closure or timing order, not from a known issuing office,
    // and in no index. The district BSA appears only in its copy list and must not become the issuer.
    query: q(5, 'GOVERNMENT', '2023-05-30'),
    index: 'EMPTY' as const,
    issuer: null,
    printed: ['मण्डलीय सहायक शिक्षा निदेशक', 'कक्षा-1 से 8 तक', '1705', '22.11.2018', '08.05.2020'],
  },
];

const present = SAMPLES.every((s) => existsSync(join(DIR, s.file)));
const reader = new TesseractReader();
afterAll(() => reader.close());

describe.skipIf(!present)('official circulars (owner samples, local only)', () => {
  for (const s of SAMPLES) {
    it(`${s.file}: printed text and digits survive OCR; the engine does not contradict the order`, { timeout: 180_000 }, async () => {
      const bytes = new Uint8Array(readFileSync(join(DIR, s.file)));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(s.sha256);
      const out = await readDocument({ kind: 'image', bytes }, { reader, limits: DEFAULT_DOCUMENT_LIMITS, readPdfText, now: () => new Date('2026-12-19T06:00:00Z') });
      if (out.kind !== 'ok') throw new Error(out.kind);
      expect(out.document.meanConfidence).toBeGreaterThan(75);
      const text = out.document.pages[0]!.lines.map((l) => l.text).join('\n');
      for (const p of s.printed) expect(text).toContain(p);
      const { x, result } = runEngine(out.document, s.query, s.index === 'EMPTY' ? [] : undefined);
      if ('issuer' in s) expect(x.document.issuerAuthority.value).toBe(s.issuer);
      // Circular 1 is the order behind Fixture A; circular 2 and new_circular2 are in no index. Neither may be called a conflict,
      // superseded or not applicable on the strength of OCR; MATCH is allowed for circular 1 only.
      const allowed = s.file === 'circular1.png' ? ['MATCH', 'REVIEW_REQUIRED', 'UNVERIFIED'] : ['REVIEW_REQUIRED', 'UNVERIFIED'];
      // A handwritten date is never taken as the issue date (new_circular2: OCR read 2023 as 2022 at confidence 64).
      if (s.file === 'new_circular2.jpg') {
        expect(x.document.issueDate.status).toBe('ABSENT');
        // A division ("षष्ठ मण्डल, लखनऊ") is not Lucknow district, and running a composite school is not a timing order.
        expect(x.document.districtMentioned.status).toBe('ABSENT');
        expect(x.document.instructions.every((i) => i.instructionType.status !== 'FOUND')).toBe(true);
      }
      expect(allowed).toContain(result.verdict);
    });
  }
});
