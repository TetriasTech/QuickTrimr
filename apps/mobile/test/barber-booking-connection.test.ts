import { barberBookingsApi } from '../src/features/barber-bookings/barber-bookings-api';

import type { SupabaseClient } from '@supabase/supabase-js';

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
