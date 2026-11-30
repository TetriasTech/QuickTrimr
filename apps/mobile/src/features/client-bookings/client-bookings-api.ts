import {
  clientBookingDetailSchema,
  clientBookingPageSchema,
} from '@quicktrimr/validation';

import { readOwnedRpc } from '@/lib/api/read-owned-rpc';

import type {
  ClientBookingPage,
  ClientBookingSegment,
} from '@quicktrimr/validation';
import type { SupabaseClient } from '@supabase/supabase-js';

export function clientBookingsApi(supabase: SupabaseClient, userId: string) {
  return {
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
        { p_booking_id: bookingId },
        signal,
      );
      if (error?.code === 'PT404') return null;
      if (error) throw error;
      return clientBookingDetailSchema.parse(data);
    },
  };
}
export type ClientBookingsApi = ReturnType<typeof clientBookingsApi>;
