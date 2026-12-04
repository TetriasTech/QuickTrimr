import {
  barberGallerySchema,
  getPublicBarberProfileResponseSchema,
  publicBarberReviewPageSchema,
  type PublicServicesCursor,
} from '@quicktrimr/validation';

import { invokeProfileMedia } from '@/features/profile-media/media-api';
import { invokeEdgeFunction } from '@/lib/api/invoke-edge-function';
import { requireOwnedSession } from '@/lib/api/read-owned-rpc';
import { supabaseEdgeTransport } from '@/lib/api/supabase-edge-transport';

import type { SupabaseClient } from '@supabase/supabase-js';

export function publicProfileApi(
  supabase: SupabaseClient,
  userId: string,
  barberId: string,
) {
  return {
    async page(after: PublicServicesCursor | undefined, signal: AbortSignal) {
      const current = await requireOwnedSession(supabase, userId, signal);
      const result = await invokeEdgeFunction(
        supabaseEdgeTransport(supabase, current.access_token, signal),
        'get-public-barber-profile',
        {
          barberId,
          ...(after ? { servicesAfter: after } : {}),
        },
      );
      await requireOwnedSession(supabase, userId, signal);
      if (result.profile && result.profile.barberId !== barberId.toLowerCase())
        throw new Error('Unexpected profile.');
      return getPublicBarberProfileResponseSchema.parse(result);
    },
    async gallery(signal: AbortSignal) {
      return barberGallerySchema.parse(
        await invokeProfileMedia(
          supabase,
          userId,
          'get-public-barber-profile/gallery',
          { body: { barberId }, signal },
        ),
      );
    },
    async reviews(after: string | null, signal: AbortSignal) {
      return publicBarberReviewPageSchema
        .nullable()
        .parse(
          await invokeProfileMedia(
            supabase,
            userId,
            'get-public-barber-profile/reviews',
            { body: { barberId, after }, signal },
          ),
        );
    },
  };
}
export type PublicProfileApi = ReturnType<typeof publicProfileApi>;
