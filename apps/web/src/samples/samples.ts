// "Try a sample" (FRONTEND 4.2, 12 "Samples"; TESTING 10 J-4, J-5, J-7). Each sample is a synthetic image of the
// team's reconstructed fixture text (scripts/m5/make-sample-images.py), visibly marked "SAMPLE", with a fixed
// selection. It runs through the normal pipeline: upload, OCR, extraction and the engine. Nothing is pre-computed;
// the result page recognises a sample only by the SHA-256 of the uploaded file and labels it.

export interface Sample {
  id: string;
  /** Served path under apps/web/public. */
  file: string;
  sha256: string;
  query: { districtCode: 'UP-LKO'; targetDate: string; classLevel: number; schoolCategory: 'GOVERNMENT' | 'AIDED' | 'PRIVATE_RECOGNISED' | 'NOT_SURE' };
  /** What the pipeline gives for it today (tests/m5/samples-ocr.test.ts); never shown before the check runs. */
  expect: { verdict: string; reasons?: string[]; warnings?: string[] };
  /** For a sample made to show the assisted correction: the value a person would type, and the assisted verdict. */
  correction?: { field: 'issueDate'; value: string; assistedVerdict: string };
}

export const SAMPLES: readonly Sample[] = [
  {
    id: 'sample-match',
    file: '/samples/sample-match.png',
    sha256: 'fc38d649883c02dcb3ed74a15d79718649f3ce3af2230b8f64d34947599b6905',
    query: { districtCode: 'UP-LKO', targetDate: '2026-12-21', classLevel: 5, schoolCategory: 'GOVERNMENT' },
    expect: { verdict: 'MATCH', reasons: ['MATCH_EXACT'], warnings: ['W_OPEN_ENDED_NO_END_DATE', 'W_EFFECTIVE_DATE_ASSUMED_FROM_ISSUE'] },
  },
  {
    id: 'sample-conflict',
    file: '/samples/sample-conflict.png',
    sha256: '44be657becf0af7fc13882331535878c45ec949c18abb2ac7395ff19514194e0',
    query: { districtCode: 'UP-LKO', targetDate: '2026-12-21', classLevel: 5, schoolCategory: 'GOVERNMENT' },
    expect: { verdict: 'CONFLICT', reasons: ['CONFLICT_FIELD_DIFFERS'] },
  },
  {
    id: 'sample-altered-date',
    file: '/samples/sample-altered-date.png',
    sha256: '62e29d87b40f27fb676a95f2b54e3aa27b7c22238a8990ec434739b7a76b751c',
    query: { districtCode: 'UP-LKO', targetDate: '2026-12-21', classLevel: 5, schoolCategory: 'GOVERNMENT' },
    expect: { verdict: 'UNVERIFIED', reasons: ['UNVERIFIED_LOOKALIKE_OF_INDEXED_ORDER'] },
  },
  {
    id: 'sample-past-order',
    file: '/samples/sample-past-order.png',
    sha256: 'f6b427ef54741a83319f3b41c5df40ea98d6dd9255d64c7c82208c0fe7665d6f',
    query: { districtCode: 'UP-LKO', targetDate: '2023-01-11', classLevel: 5, schoolCategory: 'AIDED' },
    expect: { verdict: 'UNVERIFIED', reasons: ['UNVERIFIED_ORDER_NOT_IN_FORCE_FOR_DATE'] },
  },
  // M6: the remaining outcomes. Sample 5 is a SYNTHETIC demo order (tests/demo-text), matched against the synthetic
  // demo orders in corpus/demo that the local dev server loads; it is never presented as a government record.
  {
    id: 'sample-superseded',
    file: '/samples/sample-superseded.png',
    sha256: '3908501f76ceaf5e2a074892149f41e5a8d133c312ec4a17e0d790fc817ab059',
    query: { districtCode: 'UP-LKO', targetDate: '2026-01-14', classLevel: 5, schoolCategory: 'AIDED' },
    expect: { verdict: 'SUPERSEDED', reasons: ['SUPERSEDED_BY_EXPLICIT_RELATION'] },
  },
  {
    id: 'sample-other-class',
    file: '/samples/sample-other-class.png',
    sha256: '111c4b8d965720f7ebded94d26f7690c28f885073710c474d661ac24ee3fda56',
    query: { districtCode: 'UP-LKO', targetDate: '2023-01-05', classLevel: 10, schoolCategory: 'AIDED' },
    expect: { verdict: 'NOT_APPLICABLE', reasons: ['NOT_APPLICABLE_CLASS'] },
  },
  {
    id: 'sample-missing-date',
    file: '/samples/sample-missing-date.png',
    sha256: '8ac3056147581389e666fb8511c6013bedff506f9228d3964b21e048160986bb',
    query: { districtCode: 'UP-LKO', targetDate: '2026-12-21', classLevel: 5, schoolCategory: 'GOVERNMENT' },
    expect: { verdict: 'REVIEW_REQUIRED', reasons: ['REVIEW_MISSING_ISSUE_DATE'] },
    correction: { field: 'issueDate', value: '2026-12-17', assistedVerdict: 'MATCH' },
  },
  {
    id: 'sample-blurry',
    file: '/samples/sample-blurry.png',
    sha256: '1d8c78ae222a578f2706eb98badc0cbe1871c32a9d3ead4358d82929ae6a1725',
    query: { districtCode: 'UP-LKO', targetDate: '2026-12-21', classLevel: 5, schoolCategory: 'GOVERNMENT' },
    expect: { verdict: 'REVIEW_REQUIRED', reasons: ['REVIEW_OCR_LOW_CONFIDENCE'] },
  },
];

export const sampleBySha = (sha: unknown): Sample | undefined => (typeof sha === 'string' ? SAMPLES.find((s) => s.sha256 === sha) : undefined);
