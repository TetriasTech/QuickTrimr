import {
  getPublicBarberProfileResponseSchema,
  publicBarberReviewPageSchema,
  type PublicServicesCursor,
} from '@quicktrimr/validation';

import { invokeEdgeFunction } from '@/lib/api/invoke-edge-function';
import { readOwnedRpc, requireOwnedSession } from '@/lib/api/read-owned-rpc';
import { supabaseEdgeTransport } from '@/lib/api/supabase-edge-transport';

import type { SupabaseClient } from '@supabase/supabase-js';

export function publicProfileApi(
  supabase: SupabaseClient,
  userId: string,
  barberId: string,
  serviceCategoryId?: string,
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
          ...(serviceCategoryId ? { serviceCategoryId } : {}),
        },
      );
      await requireOwnedSession(supabase, userId, signal);
      if (result.profile && result.profile.barberId !== barberId.toLowerCase())
        throw new Error('Unexpected profile.');
      const parsed = getPublicBarberProfileResponseSchema.parse(result);
      if (
        serviceCategoryId &&
        parsed.profile &&
        (parsed.profile.selectedService === undefined ||
          (parsed.profile.selectedService &&
            parsed.profile.selectedService.serviceCategoryId !==
              serviceCategoryId.toLowerCase()))
      )
        throw new Error('Unexpected selected service.');
      return parsed;
    },
    async reviews(after: string | null, signal: AbortSignal) {
      const { data, error } = await readOwnedRpc(
        supabase,
        userId,
        'list_public_barber_reviews',
        {
          p_barber_id: barberId,
          p_after: after,
        },
        signal,
      );
      if (error) throw error;
      return publicBarberReviewPageSchema.nullable().parse(data);
    },
  };
}
export type PublicProfileApi = ReturnType<typeof publicProfileApi>;
