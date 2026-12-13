import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

import {
  correlationHeader,
  edgeLog,
  proofHeader,
  receiptHeader,
  recordReceipt,
  recordReferences,
  recordVerifiedUser,
  withEdgeLogging,
} from '../context.ts';
import { loggedFetch, loggedMutationFetch } from '../transport.ts';

const supabaseOrigin = 'https://supabase.example.invalid';
const actor = randomUUID();
const bookingId = randomUUID();
const paymentId = randomUUID();
const requestId = randomUUID();

function collect(name, handler, entries, runtime) {
  return withEdgeLogging(name, handler, runtime, (line) => {
    entries.push(JSON.parse(line));
  });
}

test('structured summaries allowlist fields and drop diagnostic payloads and exceptions', async () => {
  const entries = [];
  const body = {
    cardNumber: '4111111111111111',
    card: { cvc: 'synthetic-card-cvc' },
    token: 'synthetic-private-token',
    address: '99 Synthetic St',
    nested: { phone: '0491570006', credential: 'synthetic-credential' },
  };
  const run = collect(
    'test-redaction',
    () => {
      recordVerifiedUser(actor, 'client');
      recordReferences({ bookingId, ...body });
      recordReceipt(
        JSON.stringify({
          ...body,
          transitions: [
            {
              entity: 'booking',
              before: 'on_the_way',
              after: 'arrived',
              count: 1,
              payload: body,
            },
          ],
        }),
      );
      edgeLog.warn('profile_sync.ignored_identity_mismatch', body);
      edgeLog.error(body);
      edgeLog.error('synthetic-private-token');
      throw new Error(JSON.stringify(body));
    },
    entries,
  );
  const response = await run(new Request(supabaseOrigin));
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: 'internal_error' });
  const [line] = entries;
  assert.equal(entries.length, 1);
  assert.deepEqual(line, {
    correlationId: line.correlationId,
    function: 'test-redaction',
    userId: actor,
    role: 'client',
    outcome: 'error',
    status: 500,
    durationMs: line.durationMs,
    bookingId,
    stripeRequestId: null,
    failureCount: 3,
    warningCount: 1,
    diagnostics: [
      'profile_sync.ignored_identity_mismatch',
      'edge_handler.unexpected_exception',
    ],
    transitions: [
      { entity: 'booking', before: 'on_the_way', after: 'arrived', count: 1 },
    ],
  });
  assert.match(line.correlationId, /^[0-9a-f-]{36}$/);
  assert.ok(line.durationMs >= 0);
  assert.doesNotMatch(
    JSON.stringify(line),
    /4111111111111111|Synthetic St|0491570006|synthetic-private-token|synthetic-card-cvc|synthetic-credential/,
  );
});

test('parallel invocations keep their verified actor and trace through the internal worker and Stripe', async (t) => {
  const entries = [];
  const hops = [];
  const runtime = {
    supabaseOrigin,
    serviceRoleKey: 'synthetic-runtime-service',
  };
  const worker = collect(
    'capture-authorised-payment',
    async () => {
      await loggedFetch(
        'https://api.stripe.com/v1/payment_intents/pi_Synthetic/capture',
        {
          method: 'POST',
          headers: { 'idempotency-key': 'unchanged-synthetic-idempotency' },
        },
      );
      await loggedFetch(
        supabaseOrigin + '/rest/v1/rpc/capture_authorised_payment',
        {
          method: 'POST',
          headers: { authorization: 'Bearer ' + runtime.serviceRoleKey },
        },
      );
      return Response.json({ ok: true });
    },
    entries,
    runtime,
  );

  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    const headers = new Headers(init?.headers);
    hops.push([url.pathname, headers.get(correlationHeader)]);
    assert.equal(headers.get(proofHeader), null);
    if (url.pathname.startsWith('/functions/v1/'))
      return worker(new Request(url, init));
    if (url.origin === 'https://api.stripe.com') {
      assert.equal(
        headers.get('idempotency-key'),
        'unchanged-synthetic-idempotency',
      );
      return Response.json(
        { card: 'unused' },
        { headers: { 'request-id': 'req_Synthetic' } },
      );
    }
    return Response.json(
      {},
      {
        headers: {
          [receiptHeader]: JSON.stringify({
            bookingId,
            paymentId,
            requestId,
            role: 'service_role',
            transitions: [
              {
                entity: 'payment',
                before: 'capture_pending',
                after: 'captured',
                count: 1,
              },
              {
                entity: 'booking',
                before: 'accepted_pending_payment',
                after: 'paid_confirmed',
                count: 1,
              },
            ],
          }),
        },
      },
    );
  });
  const actors = [randomUUID(), randomUUID()];
  const caller = collect(
    'accept-booking-request',
    async (request) => {
      recordVerifiedUser(
        actors[Number(new URL(request.url).searchParams.get('fixture'))],
        'barber',
      );
      await new Promise((resolve) => setImmediate(resolve));
      return loggedFetch(
        supabaseOrigin + '/functions/v1/capture-authorised-payment/sweep',
        {
          headers: { authorization: 'Bearer ' + runtime.serviceRoleKey },
        },
      );
    },
    entries,
    runtime,
  );
  const forged = randomUUID();
  await Promise.all(
    actors.map((_, slot) =>
      caller(
        new Request(`${supabaseOrigin}?fixture=${slot}`, {
          headers: {
            [correlationHeader]: forged,
            authorization: 'Bearer untrusted-caller',
          },
        }),
      ),
    ),
  );
  const roots = entries.filter(
    (line) => line.function === 'accept-booking-request',
  );
  assert.equal(roots.length, 2);
  assert.notEqual(roots[0].correlationId, roots[1].correlationId);
  assert.deepEqual(new Set(roots.map((line) => line.userId)), new Set(actors));
  for (const root of roots) {
    assert.notEqual(root.correlationId, forged);
    assert.equal(hops.filter((hop) => hop[1] === root.correlationId).length, 3);
    const child = entries.find(
      (line) =>
        line.function === 'capture-authorised-payment' &&
        line.correlationId === root.correlationId,
    );
    assert.equal(child.role, 'service_role');
    assert.equal(child.stripeRequestId, 'req_Synthetic');
    assert.equal(child.paymentId, paymentId);
    assert.equal(child.bookingId, bookingId);
    assert.equal(child.transitions.length, 2);
  }
});

test('authentication proof is scoped to the configured PostgREST origin and cached', async (t) => {
  const entries = [];
  const origin = 'https://receipt.example.invalid';
  const runtime = {
    supabaseOrigin: origin,
    serviceRoleKey: 'synthetic-service-key',
  };
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    calls.push([new URL(input), new Headers(init?.headers)]);
    if (calls.at(-1)[0].pathname === '/rest/v1/rpc/read_edge_log_receipt_key')
      return Response.json('a'.repeat(64));
    return Response.json({});
  });
  const run = collect(
    'mark-arrived',
    async () => {
      await loggedMutationFetch(origin + '/rest/v1/rpc/mark_booking_arrived', {
        headers: { authorization: 'Bearer synthetic-client' },
      });
      await loggedMutationFetch(
        'https://other.example.invalid/rest/v1/rpc/other',
        { headers: { [proofHeader]: 'do-not-forward' } },
      );
      return Response.json({});
    },
    entries,
    runtime,
  );
  await run(new Request(origin));
  await run(new Request(origin));
  assert.equal(
    calls.filter(([url]) => url.pathname.endsWith('/read_edge_log_receipt_key'))
      .length,
    1,
  );
  assert.equal(calls.length, 5);
  assert.match(calls[1][1].get(proofHeader), /^[0-9a-f]{64}$/);
  assert.notEqual(calls[1][1].get(proofHeader), calls[3][1].get(proofHeader));
  assert.equal(calls[2][1].get(proofHeader), null);
  assert.equal(calls[4][1].get(proofHeader), null);
  assert.equal(calls[2][1].get(correlationHeader), entries[0].correlationId);
  assert.doesNotMatch(
    JSON.stringify(entries),
    /synthetic-service-key|synthetic-client|do-not-forward/,
  );
});

test('aggregates batch transitions and emits exactly one line per invocation', async () => {
  const entries = [];
  const run = collect(
    'expire-booking-request',
    () => {
      for (let i = 0; i < 120; i++) {
        recordReceipt(
          JSON.stringify({
            requestId: randomUUID(),
            transitions: [
              {
                entity: 'request',
                before: 'pending',
                after: 'expired',
                count: 1,
              },
            ],
          }),
        );
        edgeLog.error('request_payment.work_will_retry', {
          raw: 'discard this',
        });
      }
      return Response.json({});
    },
    entries,
  );
  await run(new Request(supabaseOrigin));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].requestId, null);
  assert.equal(entries[0].failureCount, 120);
  assert.deepEqual(entries[0].transitions, [
    { entity: 'request', before: 'pending', after: 'expired', count: 120 },
  ]);
  assert.deepEqual(entries[0].diagnostics, ['request_payment.work_will_retry']);
  assert.doesNotMatch(JSON.stringify(entries), /discard this/);
});

test('every configured Edge entry point uses the shared serving boundary', () => {
  const functions = new URL('../../../', import.meta.url);
  const config = readFileSync(new URL('../config.toml', functions), 'utf8');
  for (const match of config.matchAll(/^\[functions\.([\w-]+)\]/gm)) {
    const name = match[1];
    const folder = new URL(name + '/', functions);
    const names = readdirSync(folder);
    const file = names.includes('serve.ts') ? 'serve.ts' : 'index.ts';
    const source = readFileSync(new URL(file, folder), 'utf8');
    assert.match(
      source,
      new RegExp(`serveLogged\\(\\s*Deno,\\s*'${name}'`),
      name,
    );
  }
});

test('an outer response preserves public headers and removes an internal receipt', async () => {
  const entries = [];
  const run = collect(
    'forwarded-response',
    () =>
      Response.json(
        { ok: true },
        {
          status: 202,
          headers: { [receiptHeader]: '{}', 'cache-control': 'no-store' },
        },
      ),
    entries,
  );
  const response = await run(new Request(supabaseOrigin));
  assert.equal(response.status, 202);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.has(receiptHeader), false);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(entries.length, 1);
});
