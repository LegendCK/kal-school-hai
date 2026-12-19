// Human-assisted review (M4, owner decision 19 Dec 2026). A person may type a critical field OCR could not read. The
// entry is stored as USER_ENTERED beside the untouched OCR value, is used only to find the saved official order, and
// never yields a definite result by itself: the document's own readable instruction must agree with the order (H-2).
import { describe, expect, it } from 'vitest';
import { A_ID } from '../helpers.js';
import { ORDER_LINES, PERMIT, scriptedReader, setup } from './helpers.js';

async function completed(lines: string[]) {
  const t = await setup({ reader: scriptedReader(lines).reader });
  const v = await t.verifyNow();
  const correct = (body: Record<string, unknown>) => t.call('POST', `/v1/verifications/${v.verificationId}/corrections`, body);
  return { t, v, correct };
}

describe('a handwritten date OCR could not read', () => {
  it('OCR alone: REVIEW_MISSING_ISSUE_DATE; with the typed date: MATCH via the saved order, marked as user-entered', async () => {
    const { t, v, correct } = await completed(ORDER_LINES({ date: null }));
    expect(v.result.verdict).toBe('REVIEW_REQUIRED');
    expect(v.result.reasonCodes).toEqual(['REVIEW_MISSING_ISSUE_DATE']);
    expect(v.extraction.fields.issueDate.status).toBe('ABSENT');

    const r = await correct({ field: 'issueDate', value: '2026-12-17', enteredBy: 'Parent', note: 'Date is handwritten at the top' });
    expect(r.status).toBe(201);
    expect(r.body.corrections).toEqual([
      expect.objectContaining({
        correctionId: 'cor_1',
        field: 'issueDate',
        value: '2026-12-17',
        origin: 'USER_ENTERED',
        enteredBy: 'Parent',
        note: 'Date is handwritten at the top',
        outcome: 'USED',
        supersededBy: null,
        ocr: expect.objectContaining({ status: 'ABSENT', value: null }),
      }),
    ]);
    const a = r.body.assistedResult;
    expect(a.verdict).toBe('MATCH');
    expect(a.matchedOrderId).toBe(A_ID);
    expect(a.warnings).toContain('W_USER_ENTERED_VALUE_USED');
    expect(a.trace.find((x: { ruleId: string }) => x.ruleId === 'H-0')).toMatchObject({ outcome: 'INFO' });
    expect(a.trace.find((x: { ruleId: string }) => x.ruleId === 'H-2')).toMatchObject({ outcome: 'PASS' });
    // The document's own instruction was compared with the order.
    expect(a.trace.some((x: { ruleId: string; outcome: string }) => x.ruleId === 'C-2' && x.outcome === 'PASS')).toBe(true);

    // The OCR-only result is unchanged and still served as `result`.
    const after = (await t.call('GET', `/v1/verifications/${v.verificationId}`)).body;
    expect(after.result).toEqual(v.result);
    expect(after.extraction.fields.issueDate).toEqual(v.extraction.fields.issueDate);
    expect(after.review.assistedResult.verdict).toBe('MATCH');

    // Provenance: OCR value, typed value and the source-verified value side by side, each with its origin.
    const review = (await t.call('GET', `/v1/verifications/${v.verificationId}/review`)).body;
    const date = review.fields.find((f: { field: string }) => f.field === 'issueDate');
    expect(date.ocr).toMatchObject({ origin: 'OCR_EXTRACTED', status: 'ABSENT', value: null });
    expect(date.userEntered).toMatchObject({ origin: 'USER_ENTERED', value: '2026-12-17', enteredBy: 'Parent', outcome: 'USED' });
    expect(date.official).toMatchObject({ origin: 'SOURCE_VERIFIED', orderId: A_ID, value: '2026-12-17' });
    const num = review.fields.find((f: { field: string }) => f.field === 'orderNumber');
    expect(num.ocr).toMatchObject({ origin: 'OCR_EXTRACTED', status: 'FOUND' });
    expect(num.userEntered).toBeNull();
  });

  it('a typed date no saved order has is not a definite result, and a later entry supersedes it with history kept', async () => {
    const { correct } = await completed(ORDER_LINES({ date: null }));
    const wrong = await correct({ field: 'issueDate', value: '2026-12-18', enteredBy: null });
    expect(wrong.body.assistedResult.verdict).not.toMatch(/^(MATCH|SUPERSEDED|CONFLICT)$/);
    expect(wrong.body.assistedResult.matchedOrderId).toBeNull();

    const fixed = await correct({ field: 'issueDate', value: '2026-12-17', enteredBy: 'Parent' });
    expect(fixed.body.corrections.map((c: { correctionId: string; supersededBy: string | null; value: string }) => [c.correctionId, c.value, c.supersededBy])).toEqual([
      ['cor_1', '2026-12-18', 'cor_2'],
      ['cor_2', '2026-12-17', null],
    ]);
    expect(fixed.body.corrections[0].enteredBy).toBeNull();
    expect(fixed.body.assistedResult.verdict).toBe('MATCH');
  });

  it('when the document\'s readable instruction differs from the order the typed date picked: review, never CONFLICT', async () => {
    const { v, correct } = await completed(ORDER_LINES({ date: null, time: 'प्रातः 10:00 बजे के पश्चात ही' }));
    expect(v.result.verdict).toBe('REVIEW_REQUIRED');
    const r = await correct({ field: 'issueDate', value: '2026-12-17' });
    expect(r.body.assistedResult.verdict).toBe('REVIEW_REQUIRED');
    expect(r.body.assistedResult.reasonCodes).toEqual(['REVIEW_USER_ENTRY_UNCONFIRMED']);
    expect(r.body.assistedResult.successorOrderId).toBeNull();
    expect(r.body.assistedResult.trace.find((x: { ruleId: string }) => x.ruleId === 'H-2')).toMatchObject({ outcome: 'FAIL' });
  });

  it('a typed date does not bypass an unresolved exception the document shows', async () => {
    const { correct } = await completed([...ORDER_LINES({ date: null }), PERMIT('19.12.2026 को कक्षा 1 से 8 तक')]);
    const r = await correct({ field: 'issueDate', value: '2026-12-17' });
    expect(r.body.assistedResult.verdict).toBe('REVIEW_REQUIRED');
    expect(r.body.assistedResult.reasonCodes).toEqual(['REVIEW_EXCEPTION_UNRESOLVED']);
  });
});

describe('an entry about a field the document shows clearly', () => {
  it('a different value is not used: REVIEW_USER_ENTRY_CONFLICT, no matched order', async () => {
    const { v, correct } = await completed(ORDER_LINES());
    expect(v.result.verdict).toBe('MATCH');
    const r = await correct({ field: 'issueDate', value: '2026-12-18' });
    expect(r.body.corrections[0]).toMatchObject({ outcome: 'CONFLICTS_WITH_DOCUMENT', ocr: { status: 'FOUND', value: '2026-12-17' } });
    expect(r.body.assistedResult).toMatchObject({ verdict: 'REVIEW_REQUIRED', reasonCodes: ['REVIEW_USER_ENTRY_CONFLICT'], matchedOrderId: null });
    expect(r.body.assistedResult.trace.at(-1)).toMatchObject({ ruleId: 'H-1', outcome: 'FAIL' });
    expect(r.body.result.verdict).toBe('MATCH'); // the OCR-only result stands
  });

  it('the same value changes nothing: no assisted result', async () => {
    const { correct } = await completed(ORDER_LINES());
    const r = await correct({ field: 'orderNumber', value: '406/ओ0एस0डी0/2026' });
    expect(r.body.corrections[0].outcome).toBe('SAME_AS_DOCUMENT');
    expect(r.body.assistedResult).toBeNull();
  });
});

describe('when corrections are accepted', () => {
  it('not before the document has been read and checked (409), and never for an unreadable document', async () => {
    const t = await setup();
    const c = await t.submit();
    const early = await t.call('POST', `/v1/verifications/${c.body.verificationId}/corrections`, { field: 'issueDate', value: '2026-12-17' });
    expect([early.status, early.body.error.code]).toEqual([409, 'NOT_READY']);
    expect((await t.call('GET', `/v1/verifications/${c.body.verificationId}/review`)).status).toBe(409);
    await t.queue.idle();

    const r = scriptedReader();
    r.state.fail = true;
    const u = await setup({ reader: r.reader });
    const v = await u.verifyNow();
    expect((await u.call('POST', `/v1/verifications/${v.verificationId}/corrections`, { field: 'issueDate', value: '2026-12-17' })).status).toBe(409);
  });

  it('only the critical fields, with valid values', async () => {
    const { correct } = await completed(ORDER_LINES({ date: null }));
    for (const bad of [{ field: 'issueDate', value: '17.12.2026' }, { field: 'issuerAuthority', value: 'DM' }, { field: 'orderNumber', value: '' }, { field: 'issueDate', value: '2026-12-17', extra: 1 }, { field: 'issueDate', value: '2026-12-17', note: 'x'.repeat(281) }]) {
      const r = await correct(bad);
      expect([r.status, r.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
    }
    expect((await correct({ field: 'issueDate', value: '2026-12-17' })).status).toBe(201);
  });

  it('an unknown verification: 404', async () => {
    const t = await setup();
    expect((await t.call('POST', `/v1/verifications/ver_${'a'.repeat(22)}/corrections`, { field: 'issueDate', value: '2026-12-17' })).status).toBe(404);
  });
});
