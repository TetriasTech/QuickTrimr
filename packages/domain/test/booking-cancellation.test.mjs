import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bookingCancellationAllocation } from '../src/index.ts';

const hour = 3_600_000;
const minute = 60_000;
const evaluatedAtMs = Date.parse('2026-11-29T00:00:00Z');
const snapshot = {
  actor: 'client',
  bookingType: 'scheduled',
  evaluatedAtMs,
  scheduledAtMs: evaluatedAtMs + 12 * hour,
  lateCancellationHours: 12,
  refundPct: 75,
  capturedCents: 4503,
  originalCommissionCents: 900,
  retainedProcessingFeeCents: 107,
};

test('scheduled cancellation uses the snapshotted boundary and rounds the refund up', () => {
  for (const actor of ['client', 'barber']) {
    const early = bookingCancellationAllocation({
      ...snapshot,
      actor,
      scheduledAtMs: snapshot.scheduledAtMs + minute,
    });
    assert.equal(early.ruleApplied, 'RULE-CANCEL-02');
    assert.equal(early.refundCents, 4503);
    assert.equal(early.barberInconvenienceCents, 0);
  }
  for (const offset of [-minute, 0]) {
    const late = bookingCancellationAllocation({
      ...snapshot,
      scheduledAtMs: snapshot.scheduledAtMs + offset,
    });
    assert.equal(late.ruleApplied, 'RULE-CANCEL-03');
    assert.equal(late.refundCents, 3378);
    assert.equal(late.barberInconvenienceCents, 1125);
  }
  assert.equal(
    bookingCancellationAllocation({ ...snapshot, lateCancellationHours: 11 })
      .ruleApplied,
    'RULE-CANCEL-02',
  );
});

test('both booking types reconcile against the original captured cents', () => {
  for (const actor of ['client', 'barber']) {
    for (const bookingType of ['available_now', 'scheduled']) {
      const outcome = bookingCancellationAllocation({
        ...snapshot,
        actor,
        bookingType,
        scheduledAtMs:
          bookingType === 'scheduled' ? snapshot.scheduledAtMs : null,
        refundPct: bookingType === 'scheduled' ? 75 : 50,
      });
      assert.equal(
        outcome.ruleApplied,
        actor === 'client' ? 'RULE-CANCEL-03' : 'RULE-CANCEL-04',
      );
      assert.equal(
        outcome.refundCents,
        actor === 'barber' ? 4503 : bookingType === 'scheduled' ? 3378 : 2252,
      );
      assert.equal(outcome.platformRetainedCents, 0);
      assert.equal(outcome.platformAfterProcessingCents, -107);
      assert.equal(
        outcome.refundCents +
          outcome.barberInconvenienceCents +
          outcome.platformAfterProcessingCents +
          snapshot.retainedProcessingFeeCents,
        4503,
      );
    }
  }
});
