import {
  barberBookingDetailSchema,
  barberBookingPageSchema,
} from '@quicktrimr/validation';

import { invokeEdgeFunction } from '@/lib/api/invoke-edge-function';
import { readOwnedRpc, requireOwnedSession } from '@/lib/api/read-owned-rpc';
import { supabaseEdgeTransport } from '@/lib/api/supabase-edge-transport';

import type {
  BarberBookingPage,
  ClientBookingSegment,
  ContractRequest,
} from '@quicktrimr/validation';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

export type BookingRefresh =
  'connected' | 'unavailable' | 'changed' | 'eta-due';

const travelFunctions = {
  mark_on_the_way: 'mark-on-the-way',
  mark_arrived: 'mark-arrived',
} as const;

export type BarberTravelAction = keyof typeof travelFunctions;

// Supabase reuses a channel by topic until the previous unsubscribe finishes.
const closingByClient = new WeakMap<
  SupabaseClient,
  Map<string, Promise<void>>
>();

export function barberBookingsApi(supabase: SupabaseClient, userId: string) {
  const pausing = new Map<string, Promise<unknown>>();

  async function requestEta(
    input: ContractRequest<'update-eta'>,
    signal?: AbortSignal,
  ) {
    const session = await requireOwnedSession(supabase, userId);
    if (signal?.aborted) throw signal.reason;
    const result = await invokeEdgeFunction(
      supabaseEdgeTransport(supabase, session.access_token, signal),
      'update-eta',
      input,
    );
    await requireOwnedSession(supabase, userId);
    if (result.bookingId !== input.bookingId)
      throw new Error('Unexpected booking response.');
    return result;
  }

  return {
    async eta(input: ContractRequest<'update-eta'>, signal?: AbortSignal) {
      const { bookingId } = input;
      const previousPause = pausing.get(bookingId);
      if (input.action !== 'pause') {
        await previousPause;
        return requestEta(input, signal);
      }
      // The next foreground visit must not race this visit's cleanup.
      const request = (previousPause ?? Promise.resolve()).then(() =>
        requestEta(input, signal),
      );
      const settled = request.catch(() => undefined);
      pausing.set(bookingId, settled);
      try {
        return await request;
      } finally {
        if (pausing.get(bookingId) === settled) pausing.delete(bookingId);
      }
    },
    async travel(action: BarberTravelAction, bookingId: string) {
      const session = await requireOwnedSession(supabase, userId);
      const result = await invokeEdgeFunction(
        supabaseEdgeTransport(supabase, session.access_token),
        travelFunctions[action],
        { bookingId },
      );
      await requireOwnedSession(supabase, userId);
      if (result.bookingId !== bookingId)
        throw new Error('Unexpected booking response.');
      return result;
    },
    async list(
      segment: ClientBookingSegment,
      cursor: BarberBookingPage['nextCursor'],
      signal: AbortSignal,
    ) {
      const { data, error } = await readOwnedRpc(
        supabase,
        userId,
        'list_barber_bookings',
        { p_segment: segment, p_cursor: cursor },
        signal,
      );
      if (error) throw error;
      return barberBookingPageSchema.parse(data);
    },
    async detail(
      bookingId: string,
      signal: AbortSignal,
      includeClient: boolean,
    ) {
      const { data, error } = await readOwnedRpc(
        supabase,
        userId,
        'get_barber_booking',
        {
          p_booking_id: bookingId,
          p_include_client: includeClient,
          p_include_travel_actions: true,
        },
        signal,
      );
      if (error?.code === 'PT404') return null;
      if (error) throw error;
      return barberBookingDetailSchema.parse(data);
    },
    watch(bookingId: string, onRefresh: (event: BookingRefresh) => void) {
      const topic = `barber-booking:${bookingId}`;
      const closing =
        closingByClient.get(supabase) ?? new Map<string, Promise<void>>();
      closingByClient.set(supabase, closing);
      let active = true;
      let channel: RealtimeChannel | undefined;

      async function open() {
        await closing.get(topic);
        if (!active) return;
        if (
          supabase
            .getChannels()
            .some((existing) => existing.topic === `realtime:${topic}`)
        ) {
          onRefresh('unavailable');
          return;
        }
        channel = supabase.channel(topic, { config: { private: true } });
        channel
          .on('broadcast', { event: 'booking-changed' }, () => {
            if (active) onRefresh('changed');
          })
          .on('broadcast', { event: 'eta-due' }, () => {
            if (active) onRefresh('eta-due');
          })
          .subscribe((state) => {
            if (active)
              onRefresh(state === 'SUBSCRIBED' ? 'connected' : 'unavailable');
          });
      }

      open().catch(() => {
        if (active) onRefresh('unavailable');
      });
      return () => {
        active = false;
        if (!channel) return;
        const removal = supabase.removeChannel(channel).then(
          () => undefined,
          () => undefined,
        );
        closing.set(topic, removal);
        removal
          .then(() => {
            if (closing.get(topic) === removal) closing.delete(topic);
          })
          .catch(() => undefined);
      };
    },
  };
}
export type BarberBookingsApi = ReturnType<typeof barberBookingsApi>;
