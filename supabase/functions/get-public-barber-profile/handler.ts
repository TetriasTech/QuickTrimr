import {
  getPublicBarberProfileRequestSchema,
  getPublicBarberProfileResponseSchema,
  publicBarberProfileSchema,
  userRoleSchema,
} from '@quicktrimr/validation';
import { z } from 'zod';

import { createStoredRoleVerifier } from '../_shared/auth/stored-role.ts';
import { edgeLog } from '../_shared/logging/context.ts';
import { loggedFetch } from '../_shared/logging/transport.ts';
import {
  signBarberPhoto,
  signBarberServicePhotos,
} from '../_shared/profiles/signed-photo.ts';
import { json } from '../_shared/responses/json.mts';

// Internal result may contain the photo identifier; never forward the RPC object.
const rpcResult = z.strictObject({
  photoId: z.string().nullable(),
  profile: z.unknown(),
});
export function createPublicBarberProfileHandler({
  supabaseUrl,
  anonKey,
  serviceRoleKey,
  fetcher = loggedFetch,
  log = edgeLog,
}: {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  fetcher?: typeof fetch;
  log?: Pick<Console, 'error'>;
}) {
  const baseUrl = new URL(supabaseUrl);
  const verifyRole = createStoredRoleVerifier({ baseUrl, anonKey, fetcher });
  return async (request: Request) => {
    if (request.method !== 'POST')
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    try {
      const caller = await verifyRole(
        request.headers.get('authorization'),
        userRoleSchema.enum.client,
      );
      if ('error' in caller)
        return json({ error: caller.error }, caller.status);
      const parsed = getPublicBarberProfileRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) {
        const fields: Record<string, string> = {};
        for (const issue of parsed.error.issues)
          fields[String(issue.path[0] ?? '_request')] ??= issue.message;
        return json({ error: 'validation_failed', fields }, 422);
      }
      const response = await fetcher(
        new URL('/rest/v1/rpc/get_public_barber_profile', baseUrl),
        {
          method: 'POST',
          headers: {
            apikey: serviceRoleKey,
            authorization: `Bearer ${serviceRoleKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            p_client_id: caller.userId,
            p_barber_id: parsed.data.barberId,
            p_after: parsed.data.servicesAfter ?? null,
            p_service_category_id: parsed.data.serviceCategoryId ?? null,
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        },
      );
      const body: unknown = await response.json();
      if (!response.ok) {
        if (
          response.status === 403 &&
          body &&
          typeof body === 'object' &&
          'message' in body &&
          body.message === 'public_profile_forbidden'
        )
          return json({ error: 'forbidden' }, 403);
        throw new Error('Public profile lookup failed.');
      }
      const result = rpcResult.parse(body);
      if (result.profile === null) return json({ profile: null }, 200);
      if (!result.profile || typeof result.profile !== 'object')
        throw new Error('Invalid profile.');
      const profile = publicBarberProfileSchema.parse({
        ...result.profile,
        photoUrl: null,
      });
      if (
        parsed.data.serviceCategoryId &&
        (profile.selectedService === undefined ||
          (profile.selectedService &&
            profile.selectedService.serviceCategoryId !==
              parsed.data.serviceCategoryId))
      )
        throw new Error('Unexpected selected service.');
      if (profile.barberId !== parsed.data.barberId)
        throw new Error('Unexpected profile.');
      const serviceIds = [
        ...new Set([
          ...profile.services.map(({ id }) => id),
          ...(profile.selectedService ? [profile.selectedService.id] : []),
        ]),
      ];
      const [photoUrl, servicePhotos] = await Promise.all([
        signBarberPhoto({
          baseUrl,
          serviceRoleKey,
          userId: profile.barberId,
          photoId: result.photoId,
          fetcher,
        }),
        signBarberServicePhotos({
          baseUrl,
          serviceRoleKey,
          barberId: profile.barberId,
          serviceIds,
          fetcher,
        }).catch(() => []),
      ]);
      const photos = new Map(
        serviceIds.map((id, index) => [id, servicePhotos[index]]),
      );
      const withPhoto = (service: (typeof profile.services)[number]) => {
        const photo = photos.get(service.id);
        return photo ? { ...service, photoUrl: photo } : service;
      };
      return json(
        getPublicBarberProfileResponseSchema.parse({
          profile: {
            ...profile,
            photoUrl,
            services: profile.services.map(withPhoto),
            ...(profile.selectedService
              ? { selectedService: withPhoto(profile.selectedService) }
              : {}),
          },
        }),
        200,
      );
    } catch {
      log.error('public_barber_profile.internal_error');
      return json({ error: 'internal_error' }, 500);
    }
  };
}
