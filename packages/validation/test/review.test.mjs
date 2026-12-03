import assert from 'node:assert/strict';
import test from 'node:test';

import { CONTRACTS } from '../src/index.ts';

const { requestSchema } = CONTRACTS['create-review'];
const bookingId = 'b45685da-b089-4a05-90e6-a80c5cb8e1b1';

test('accepts all ten half-star selections and rejects out-of-range or quarter-star inputs', () => {
  for (let halves = 1; halves <= 10; halves++) {
    const rating = halves / 2;
    assert.deepEqual(requestSchema.parse({ bookingId, rating }), {
      bookingId,
      rating,
    });
  }
  for (const rating of [0, 0.25, 4.25, 5.5, '4.5', null]) {
    assert.equal(requestSchema.safeParse({ bookingId, rating }).success, false);
  }
});

test('trims optional text and counts Unicode characters at the configured limit', () => {
  const text = '✂'.repeat(499) + '💈';
  const request = { bookingId, rating: 4.5 };
  assert.equal(
    requestSchema.parse({ ...request, text: ' ' + text + '  ' }).text,
    text,
  );
  for (const invalid of ['   ', text + 'x', 'good\0cut', null]) {
    assert.equal(
      requestSchema.safeParse({ ...request, text: invalid }).success,
      false,
    );
  }
  assert.equal(
    requestSchema.safeParse({ ...request, barberRating: 5 }).success,
    false,
  );
});
