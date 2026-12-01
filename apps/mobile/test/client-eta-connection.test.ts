import { clientBookingsApi } from '../src/features/client-bookings/client-bookings-api';

import type { SupabaseClient } from '@supabase/supabase-js';

test('private client ETA accepts only the matching, strict payload while subscribed', async () => {
  const bookingId = 'e1bb89f2-6b93-4eea-b8ee-46b123b874fc';
  const foreignId = '8a950a26-8846-44c6-bef6-f1a6031b7bdd';
  const payload = {
    bookingId,
    etaMinutes: 7,
    etaUpdatedAt: '2026-12-01T06:22:00Z',
    etaExpiresAt: '2026-12-01T06:25:00Z',
  };
  const handlers = new Map<string, (event: { payload: unknown }) => void>();
  let onState: ((state: string) => void) | undefined;
  const channel = {
    on: jest.fn(
      (
        _kind,
        { event }: { event: string },
        callback: (message: { payload: unknown }) => void,
      ) => {
        handlers.set(event, callback);
      },
    ),
    subscribe: jest.fn((callback: (state: string) => void) => {
      onState = callback;
    }),
  };
  const client = {
    channel: jest.fn(() => channel),
    getChannels: jest.fn(() => []),
    removeChannel: jest.fn(async () => 'ok'),
  };
  const notify = jest.fn();
  const unsubscribe = clientBookingsApi(
    client as unknown as SupabaseClient,
    'client',
  ).watchEta(bookingId, notify);
  await Promise.resolve();
  expect(client.channel).toHaveBeenCalledWith(
    'client-booking-eta:' + bookingId,
    { config: { private: true } },
  );

  const estimate = handlers.get('eta');
  const unavailable = handlers.get('eta-unavailable');
  expect(estimate).toBeDefined();
  expect(unavailable).toBeDefined();
  estimate?.({ payload });
  expect(notify).not.toHaveBeenCalled();
  onState?.('SUBSCRIBED');
  expect(notify).toHaveBeenCalledWith({ type: 'connection', connected: true });
  notify.mockClear();

  estimate?.({ payload: { ...payload, bookingId: foreignId } });
  estimate?.({ payload: { ...payload, origin: { lat: 1, lng: 1 } } });
  estimate?.({ payload: { ...payload, etaMinutes: null } });
  unavailable?.({ payload: { invalidatedAt: 'not a date' } });
  expect(notify).not.toHaveBeenCalled();

  estimate?.({ payload });
  const invalidatedAt = '2026-12-01T06:22:01Z';
  unavailable?.({ payload: { id: bookingId, invalidatedAt } });
  expect(notify.mock.calls).toEqual([
    [{ type: 'estimate', estimate: payload }],
    [{ type: 'unavailable', invalidatedAt }],
  ]);
  onState?.('CHANNEL_ERROR');
  expect(notify).toHaveBeenLastCalledWith({
    type: 'connection',
    connected: false,
  });
  unsubscribe();
  notify.mockClear();
  onState?.('SUBSCRIBED');
  estimate?.({ payload });
  expect(notify).not.toHaveBeenCalled();
  expect(client.removeChannel).toHaveBeenCalledWith(channel);
});
