import {
  clientDisputeFormSchema,
  clientDisputeReceiptSchema,
  createReviewRequestSchema,
  createReviewResponseSchema,
  etaUnavailableSignalSchema,
  freshEtaSchema,
  reviewPublicationSchema,
  reviewPublicationResponseSchema,
} from '@quicktrimr/validation';

import { invokeProfileMedia } from '@/features/profile-media/media-api';
import {
  EdgeFunctionError,
  invokeEdgeFunction,
} from '@/lib/api/invoke-edge-function';
import { readOwnedRpc, requireOwnedSession } from '@/lib/api/read-owned-rpc';
import { supabaseEdgeTransport } from '@/lib/api/supabase-edge-transport';
import { watchPrivateBroadcast } from '@/lib/api/watch-private-broadcast';

import type {
  ClientBookingDetail,
  ClientBookingPage,
  ClientBookingSegment,
  ClientBookingSummary,
  ContractName,
  ContractRequest,
  CreateReviewRequest,
  FreshEta,
  OpenDisputeRequest,
} from '@quicktrimr/validation';
import type { SupabaseClient } from '@supabase/supabase-js';

export type ClientEtaEvent =
  | { type: 'connection'; connected: boolean }
  | { type: 'estimate'; estimate: FreshEta }
  | { type: 'unavailable'; invalidatedAt: string };

export type ReviewableBooking = ClientBookingSummary & {
  reviewDeadlineAt?: number;
};

function observeReview<T extends ClientBookingSummary>(
  booking: T,
  serverNow: string,
  observedAt: number,
): T & ReviewableBooking {
  if (!booking.review?.eligible || !booking.review.deadline) return booking;
  return {
    ...booking,
    reviewDeadlineAt:
      observedAt + Date.parse(booking.review.deadline) - Date.parse(serverNow),
  };
}

export function clientBookingsApi(supabase: SupabaseClient, userId: string) {
  async function invokeOwned<Name extends ContractName>(
    name: Name,
    request: ContractRequest<Name>,
    signal?: AbortSignal,
  ) {
    const session = await requireOwnedSession(supabase, userId, signal);
    const result = await invokeEdgeFunction(
      supabaseEdgeTransport(supabase, session.access_token, signal),
      name,
      request,
    );
    await requireOwnedSession(supabase, userId, signal);
    return result;
  }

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
    ): Promise<{
      items: ReviewableBooking[];
      nextCursor: ClientBookingPage['nextCursor'];
    }> {
      const result = await invokeOwned(
        'read-client-bookings',
        {
          segment,
          cursor,
          includeReviewDetails: true,
        },
        signal,
      );
      if (!('page' in result) || !result.reviewServerNow)
        throw new Error('Unexpected booking list.');
      const observedAt = performance.now();
      const serverNow = result.reviewServerNow;
      return {
        ...result.page,
        items: result.page.items.map((booking) =>
          observeReview(booking, serverNow, observedAt),
        ),
      };
    },
    async detail(
      bookingId: string,
      signal: AbortSignal,
    ): Promise<(ClientBookingDetail & ReviewableBooking) | null> {
      try {
        const result = await invokeOwned(
          'read-client-bookings',
          {
            bookingId,
            includeReviewDetails: true,
          },
          signal,
        );
        if (
          !('booking' in result) ||
          result.booking.id !== bookingId.toLowerCase() ||
          !result.reviewServerNow
        )
          throw new Error('Unexpected booking detail.');
        return observeReview(
          result.booking,
          result.reviewServerNow,
          performance.now(),
        );
      } catch (error) {
        if (error instanceof EdgeFunctionError && error.status === 404) {
          await requireOwnedSession(supabase, userId, signal);
          return null;
        }
        throw error;
      }
    },
    async createReview(input: CreateReviewRequest, photos: string[] = []) {
      if (!photos.length) return invokeOwned('create-review', input);
      const form = new FormData();
      form.append(
        'review',
        JSON.stringify(createReviewRequestSchema.parse(input)),
      );
      for (const uri of photos)
        form.append('photo', {
          uri,
          type: 'image/jpeg',
          name: 'review.jpg',
        } as unknown as Blob);
      return createReviewResponseSchema.parse(
        await invokeProfileMedia(supabase, userId, 'create-review', {
          body: form,
        }),
      );
    },
    async reviewPublication(bookingId: string, signal: AbortSignal) {
      const { data, error } = await readOwnedRpc(
        supabase,
        userId,
        'get_own_review_publication',
        {
          p_booking_id: bookingId,
        },
        signal,
      );
      if (error) throw error;
      return reviewPublicationSchema.parse(data);
    },
    async setReviewPublication(bookingId: string, publish: boolean) {
      const result = await invokeProfileMedia(
        supabase,
        userId,
        'create-review/author',
        {
          body: { bookingId, publish },
        },
      );
      return reviewPublicationResponseSchema.parse(result).published;
    },
    async openDispute({ bookingId, ...form }: OpenDisputeRequest) {
      const input = clientDisputeFormSchema.parse(form);
      const session = await requireOwnedSession(supabase, userId);
      const result = await invokeEdgeFunction(
        supabaseEdgeTransport(supabase, session.access_token),
        'open-dispute',
        { bookingId, ...input },
      );
      await requireOwnedSession(supabase, userId);
      return { id: result.disputeId, status: result.status };
    },
    async latestDispute(bookingId: string, signal: AbortSignal) {
      const session = await requireOwnedSession(supabase, userId, signal);
      // The existing dispute RLS binds the result to the verified owner.
      const { data, error } = await supabase
        .from('disputes')
        .select('id,status')
        .eq('booking_id', bookingId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(1)
        .setHeader('Authorization', `Bearer ${session.access_token}`)
        .abortSignal(signal)
        .maybeSingle();
      await requireOwnedSession(supabase, userId, signal);
      if (error) throw error;
      return clientDisputeReceiptSchema.nullable().parse(data);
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
