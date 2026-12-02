import {
  clientBookingDetailSchema,
  clientBookingPageSchema,
  etaUnavailableSignalSchema,
  freshEtaSchema,
} from '@quicktrimr/validation';

import { invokeEdgeFunction } from '@/lib/api/invoke-edge-function';
import { readOwnedRpc, requireOwnedSession } from '@/lib/api/read-owned-rpc';
import { supabaseEdgeTransport } from '@/lib/api/supabase-edge-transport';
import { watchPrivateBroadcast } from '@/lib/api/watch-private-broadcast';

import type {
  ClientBookingPage,
  ClientBookingSegment,
  FreshEta,
} from '@quicktrimr/validation';
import type { SupabaseClient } from '@supabase/supabase-js';

export type ClientEtaEvent =
  | { type: 'connection'; connected: boolean }
  | { type: 'estimate'; estimate: FreshEta }
  | { type: 'unavailable'; invalidatedAt: string };

export function clientBookingsApi(supabase: SupabaseClient, userId: string) {
  return {
    watchStatus(bookingId: string, refresh: () => void) {
      return watchPrivateBroadcast(
        supabase,
        `client-booking-status:${bookingId}`,
        { 'booking-changed': refresh },
        (connected) => {
          // Recheck status on join or rejoin. Events before the join are not replayed.
          if (connected) refresh();
        },
      );
    },
    watchEta(bookingId: string, notify: (event: ClientEtaEvent) => void) {
      return watchPrivateBroadcast(
        supabase,
        `client-booking-eta:${bookingId}`,
        {
          eta(payload) {
            const result = freshEtaSchema.safeParse(payload);
            if (result.success && result.data.bookingId === bookingId)
              notify({ type: 'estimate', estimate: result.data });
          },
          'eta-unavailable'(payload) {
            const result = etaUnavailableSignalSchema.safeParse(payload);
            if (result.success)
              notify({
                type: 'unavailable',
                invalidatedAt: result.data.invalidatedAt,
              });
          },
        },
        (connected) => notify({ type: 'connection', connected }),
      );
    },
    async list(
      segment: ClientBookingSegment,
      cursor: ClientBookingPage['nextCursor'],
      signal: AbortSignal,
    ) {
      const { data, error } = await readOwnedRpc(
        supabase,
        userId,
        'list_client_bookings',
        { p_segment: segment, p_cursor: cursor },
        signal,
      );
      if (error) throw error;
      return clientBookingPageSchema.parse(data);
    },
    async detail(bookingId: string, signal: AbortSignal) {
      const { data, error } = await readOwnedRpc(
        supabase,
        userId,
        'get_client_booking',
        { p_booking_id: bookingId, p_include_completion: true },
        signal,
      );
      if (error?.code === 'PT404') return null;
      if (error) throw error;
      return clientBookingDetailSchema.parse(data);
    },
    async complete(bookingId: string) {
      const session = await requireOwnedSession(supabase, userId);
      const result = await invokeEdgeFunction(
        supabaseEdgeTransport(supabase, session.access_token),
        'confirm-job-complete-by-client',
        { bookingId },
      );
      await requireOwnedSession(supabase, userId);
      if (result.bookingId !== bookingId)
        throw new Error('Unexpected booking response.');
      return result;
    },
  };
}
export type ClientBookingsApi = ReturnType<typeof clientBookingsApi>;
