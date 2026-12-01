import assert from 'node:assert/strict';
import test from 'node:test';

import { routeDurationMinutes } from '@quicktrimr/domain';

import { freshEtaHandler } from '../../_shared/bookings/fresh-eta-handler.ts';

const bookingId = 'a1e8ff2b-faa4-45da-b9b8-66109587ec3a';
const samplePermit = 'ef77de90-8633-4aee-b69e-da2e25ee1e9d';
const barberId = '7a60652b-d743-46e8-a00f-f36bccd6b094';
const destination = { lat: -33.8732, lng: 151.2086 };
const origin = { lat: -33.8687, lng: 151.206 };

test('rounds up precisely and rejects malformed or unsafe provider durations', () => {
  for (const [input, expected] of [
    ['0s', 0],
    ['0.000000001s', 1],
    ['60s', 1],
    ['60.000000001s', 2],
    ['61s', 2],
    ['120.000s', 2],
    ['-60s', null],
    ['1m', null],
    ['1e2s', null],
    ['9007199254740992s', null],
  ])
    assert.equal(routeDurationMinutes(input), expected, input);
});

function requestSample({ result, stillEligible = true, granted = true }) {
  const calls = [];
  const expiresAt = new Date(Date.now() + 180000).toISOString();
  const handler = freshEtaHandler({
    supabaseUrl: 'https://local.invalid',
    anonKey: 'fake-public',
    serviceRoleKey: 'fake-service',
    googleKey: 'fake-provider',
    fetcher: async (input, options) => {
      const url = new URL(input);
      const payload = options.body && JSON.parse(options.body);
      calls.push({ url, payload, headers: options.headers });
      if (url.pathname === '/auth/v1/user')
        return Response.json({ id: barberId, role: 'authenticated' });
      if (url.hostname === 'routes.googleapis.com') {
        if (result instanceof Error) throw result;
        return result;
      }
      if (url.pathname === '/rest/v1/rpc/booking_eta_step') {
        assert.equal(payload.p_barber_id, barberId);
        assert.equal(payload.p_permit, samplePermit);
        if (payload.p_step === 'finish')
          return Response.json(stillEligible ? new Date().toISOString() : null);
        assert.equal(payload.p_step, 'sample');
        return Response.json(
          granted
            ? { sharing: true, destination, expiresAt }
            : { sharing: true },
        );
      }
      assert.equal(url.pathname, '/realtime/v1/api/broadcast');
      return new Response(null, { status: 202 });
    },
  });
  return {
    calls,
    response: handler(
      new Request('https://local.invalid/functions/v1/update-eta', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-user-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          bookingId,
          action: 'sample',
          samplePermit,
          ...origin,
          userId: 'forged',
        }),
      }),
    ),
  };
}

test('claim precedes the minimal server-only Maps request and completion', async () => {
  const { calls, response } = requestSample({
    result: Response.json({
      routes: [{ duration: '61s', polyline: 'private' }],
    }),
  });
  const fresh = await response;
  assert.equal(fresh.headers.get('cache-control'), 'no-store');
  const payload = await fresh.json();
  assert.equal(payload.etaMinutes, 2);
  assert.deepEqual(Object.keys(payload).sort(), [
    'bookingId',
    'etaExpiresAt',
    'etaMinutes',
    'etaUpdatedAt',
  ]);
  assert.deepEqual(
    calls.map(({ url }) => url.pathname),
    [
      '/auth/v1/user',
      '/rest/v1/rpc/booking_eta_step',
      '/directions/v2:computeRoutes',
      '/rest/v1/rpc/booking_eta_step',
      '/realtime/v1/api/broadcast',
    ],
  );
  assert.deepEqual(calls[2].payload, {
    origin: {
      location: { latLng: { latitude: origin.lat, longitude: origin.lng } },
    },
    destination: {
      location: {
        latLng: { latitude: destination.lat, longitude: destination.lng },
      },
    },
    travelMode: 'DRIVE',
  });
  assert.equal(calls[2].headers['X-Goog-FieldMask'], 'routes.duration');
  assert.equal(calls[2].headers['X-Goog-Api-Key'], 'fake-provider');
  assert.deepEqual(calls[4].payload.messages, [
    {
      topic: 'client-booking-eta:' + bookingId,
      event: 'eta',
      private: true,
      payload,
    },
  ]);
});

test('early, unavailable and invalidated work return no fallback or broadcast', async () => {
  for (const options of [
    { granted: false },
    { result: Response.json({ routes: [] }) },
    { result: Response.json({ error: 'provider failure' }, { status: 429 }) },
    { result: new Error('simulated network failure') },
    {
      stillEligible: false,
      result: Response.json({ routes: [{ duration: '61s' }] }),
    },
  ]) {
    const { calls, response } = requestSample(options);
    assert.deepEqual(await (await response).json(), {
      bookingId,
      etaMinutes: null,
      etaUpdatedAt: null,
      etaExpiresAt: null,
      sharing: options.stillEligible !== false,
    });
    assert.equal(
      calls.filter(({ url }) => url.hostname === 'routes.googleapis.com')
        .length,
      options.granted === false ? 0 : 1,
    );
    assert.equal(
      calls.some(({ url }) => url.pathname.includes('broadcast')),
      false,
    );
  }
});
