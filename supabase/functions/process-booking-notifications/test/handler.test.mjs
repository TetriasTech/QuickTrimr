import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

import { BOOKING_REQUEST_RECEIVED_SIGNAL } from '@quicktrimr/shared';

import { expoPushProvider, pushKind, pushMessage } from '../expo.ts';
import { bookingPushHandler } from '../handler.ts';

const token = 'ExpoPushToken[SyntheticOnly]';
const expiresAt = Math.floor(Date.now() / 1000) + 300;

test('every push kind produces only generic copy and the approved request signal', () => {
  for (const kind of pushKind.options) {
    const message = pushMessage({ token, expiresAt, kind });
    assert.deepEqual(
      Object.keys(message).sort(),
      [
        'body',
        'channelId',
        'expiration',
        'title',
        'to',
        ...(kind === 'request_received' ? ['data'] : []),
      ].sort(),
    );
    assert.equal(message.channelId, 'booking-updates');
    assert.equal(message.expiration, expiresAt);
    assert.ok(message.body.length > 0);
    if (kind === 'request_received')
      assert.deepEqual(message.data, {
        event: BOOKING_REQUEST_RECEIVED_SIGNAL,
      });
  }
});

test('Expo ambiguity, rejection and ticket or receipt acceptance remain distinct', async () => {
  const id = randomUUID();
  const ticketId = randomUUID();
  const send = [
    {
      id,
      message: pushMessage({ kind: 'request_received', token, expiresAt }),
    },
  ];
  assert.deepEqual(
    await expoPushProvider(async () => {
      throw Error('timeout');
    }).send(send),
    [{ id, state: 'unknown' }],
  );
  assert.deepEqual(
    await expoPushProvider(
      async () => new Response(null, { status: 429 }),
    ).send(send),
    [{ id, state: 'retry' }],
  );
  assert.deepEqual(
    await expoPushProvider(async () =>
      Response.json({ data: [{ status: 'ok', id: ticketId }] }),
    ).send(send),
    [{ id, state: 'accepted', ticket_id: ticketId }],
  );
  const receipt = [{ id, ticketId }];
  assert.deepEqual(
    await expoPushProvider(async () => Response.json({ data: {} })).receipts(
      receipt,
    ),
    [{ id, state: 'receipt_pending' }],
  );
  assert.deepEqual(
    await expoPushProvider(async () =>
      Response.json({ data: { [ticketId]: { status: 'ok' } } }),
    ).receipts(receipt),
    [{ id, state: 'handed_off' }],
  );
  assert.deepEqual(
    await expoPushProvider(async () =>
      Response.json({
        data: {
          [ticketId]: {
            status: 'error',
            details: { error: 'DeviceNotRegistered' },
          },
        },
      }),
    ).receipts(receipt),
    [{ id, state: 'invalid' }],
  );
});

test('dispatch records a lost provider response and skips a review without eligibility', async () => {
  const lease = randomUUID();
  const received = randomUUID();
  const review = randomUUID();
  const calls = [];
  const handler = bookingPushHandler({
    supabaseUrl: 'http://localhost:54321',
    serviceRoleKey: 'dummy',
    log: { error() {} },
    fetcher: async (url, request) => {
      const { pathname } = new URL(url);
      const body = JSON.parse(request.body);
      calls.push({ pathname, body });
      switch (pathname.split('/').at(-1)) {
        case 'start_booking_push_run':
          return Response.json(lease);
        case 'take_booking_push_work':
          return Response.json({
            ambiguous: 0,
            receipts: [],
            messages: [
              {
                id: received,
                kind: 'request_received',
                expiresAt,
                token,
                review: null,
              },
              {
                id: review,
                kind: 'review_prompt',
                expiresAt,
                token,
                review: null,
              },
            ],
          });
        case 'send':
          throw Error('Lost provider response');
        case 'record_booking_push_results':
          return Response.json(1);
        case 'finish_booking_push_run':
          return new Response(null, { status: 204 });
        default:
          throw Error('Unexpected endpoint');
      }
    },
  });
  const result = await handler(
    new Request('http://localhost', {
      method: 'POST',
      headers: { authorization: 'Bearer test' },
      body: '{}',
    }),
  );
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), {
    claimed: 2,
    submitted: 0,
    failed: 1,
  });
  assert.equal(calls[2].body.length, 1);
  assert.deepEqual(calls[3].body, {
    p_lease: lease,
    p_results: [
      { id: received, state: 'unknown' },
      { id: review, state: 'skipped' },
    ],
  });
  assert.deepEqual(calls[4].body, { p_lease: lease, p_failed: true });
});
