// The Mode B browser run deletes the checks it created, found in the process function's log lines. Only well-formed
// verification IDs are taken, each once; nothing else in a log line is used.
import { describe, expect, it } from 'vitest';
import { verificationIds } from '../../e2e/modeb/teardown.js';

describe('Mode B e2e teardown', () => {
  it('takes each well-formed verification ID once from the log lines', () => {
    const log = [
      '{"msg":"verification","verificationId":"ver_WLE-PsycrL8xVqTlgA79Fg","status":"COMPLETE"}',
      'REPORT RequestId: e84fa3d0 Duration: 19442.27 ms',
      '{"msg":"verification","verificationId":"ver_WLE-PsycrL8xVqTlgA79Fg","status":"COMPLETE"}',
      '{"msg":"verification","verificationId":"ver_Tq41ZBiDjEX3D1bbXnRsWQ","status":"FAILED"}',
      '{"verificationId":"ver_short"}',
      '{"verificationId":"upl_Tq41ZBiDjEX3D1bbXnRsWQ"}',
    ].join('\n');
    expect(verificationIds(log)).toEqual(['ver_WLE-PsycrL8xVqTlgA79Fg', 'ver_Tq41ZBiDjEX3D1bbXnRsWQ']);
  });
  it('finds nothing in an empty log', () => {
    expect(verificationIds('')).toEqual([]);
  });
});
