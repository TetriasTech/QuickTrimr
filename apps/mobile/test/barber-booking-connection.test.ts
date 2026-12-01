import { barberBookingsApi } from '../src/features/barber-bookings/barber-bookings-api';

import type { SupabaseClient } from '@supabase/supabase-js';

test('booking detail explicitly requests travel and completion actions', async () => {
  const rpc = jest.fn(() => ({
    setHeader: () => ({
      abortSignal: async () => ({ error: { code: 'PT404' } }),
    }),
  }));
  const client = {
    rpc,
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: 'barber' } } },
      }),
    },
  } as unknown as SupabaseClient;
  const signal = new AbortController().signal;
  expect(
    await barberBookingsApi(client, 'barber').detail('booking', signal, false),
  ).toBeNull();
  expect(rpc).toHaveBeenCalledWith('get_barber_booking', {
    p_booking_id: 'booking',
    p_include_client: false,
    p_include_travel_actions: true,
    p_include_completion: true,
  });
});

test('reopening a booking waits for its previous private channel to disconnect', async () => {
  const id = 'ab461011-c250-4fc6-bb72-6c6fffb72409';
  const listeners: ((state: string) => void)[] = [];
  const channel = {
    topic: 'realtime:barber-booking:' + id,
    on: () => channel,
    subscribe: (listener: (state: string) => void) => {
      listeners.push(listener);
      listener('SUBSCRIBED');
      return channel;
    },
  };
  let current = false;
  let remove!: () => void;
  const supabase = {
    getChannels: () => (current ? [channel] : []),
    channel: jest.fn(() => {
      current = true;
      return channel;
    }),
    removeChannel: jest.fn(
      () =>
        new Promise<void>((resolve) => {
          remove = () => {
            current = false;
            resolve();
          };
        }),
    ),
  };
  const client = supabase as unknown as SupabaseClient;
  const first = jest.fn();
  const second = jest.fn();
  const stopFirst = barberBookingsApi(client, 'barber').watch(id, first);
  await Promise.resolve();
  expect(first).toHaveBeenCalledWith('connected');
  stopFirst();
  const stopSecond = barberBookingsApi(client, 'barber').watch(id, second);
  await Promise.resolve();
  expect(supabase.channel).toHaveBeenCalledTimes(1);
  expect(second).not.toHaveBeenCalled();
  remove();
  await Promise.resolve();
  await Promise.resolve();
  expect(supabase.channel).toHaveBeenCalledTimes(2);
  expect(second).toHaveBeenCalledWith('connected');
  listeners[0]?.('CLOSED');
  expect(first).toHaveBeenCalledTimes(1);
  stopSecond();
  remove();
});
