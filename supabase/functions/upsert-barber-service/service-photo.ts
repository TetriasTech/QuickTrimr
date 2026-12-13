import {
  barberPhotoLimits,
  barberServicePhotoBucket,
  barberServicePhotoPath,
} from '@quicktrimr/shared';
import { postgresUuidSchema, userRoleSchema } from '@quicktrimr/validation';

import { createStoredRoleVerifier } from '../_shared/auth/stored-role.ts';
import { edgeLog } from '../_shared/logging/context.ts';
import { loggedFetch } from '../_shared/logging/transport.ts';
import { json } from '../_shared/responses/json.mts';
import { normalizeBarberPhoto } from '../complete-barber-profile/photo.ts';

export function createServicePhotoHandler({
  supabaseUrl,
  anonKey,
  serviceRoleKey,
  fetcher = loggedFetch,
}: {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  fetcher?: typeof fetch;
}) {
  const baseUrl = new URL(supabaseUrl);
  const verifyRole = createStoredRoleVerifier({ baseUrl, anonKey, fetcher });
  const headers = {
    apikey: serviceRoleKey,
    authorization: `Bearer ${serviceRoleKey}`,
  };
  return async (request: Request) => {
    if (request.method !== 'POST')
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    try {
      const caller = await verifyRole(
        request.headers.get('authorization'),
        userRoleSchema.enum.barber,
      );
      if ('error' in caller)
        return json({ error: caller.error }, caller.status);
      const service = postgresUuidSchema.safeParse(
        new URL(request.url).pathname.split('/').at(-1),
      );
      if (!service.success)
        return json(
          {
            error: 'validation_failed',
            fields: { serviceId: 'Choose a saved service.' },
          },
          422,
        );
      const serviceId = service.data.toLowerCase();

      const lookup = new URL('/rest/v1/barber_services', baseUrl);
      lookup.search = new URLSearchParams({
        select: 'id,service_categories!inner(id)',
        id: `eq.${serviceId}`,
        barber_id: `eq.${caller.userId}`,
        archived_at: 'is.null',
        'service_categories.archived_at': 'is.null',
        limit: '1',
      }).toString();
      const owned = await fetcher(lookup, {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!owned.ok) throw new Error('Service lookup failed.');
      const rows: unknown = await owned.json();
      if (!Array.isArray(rows)) throw new Error('Invalid service result.');
      if (!rows.length) return json({ error: 'not_found' }, 404);

      const image = await normalizeBarberPhoto(request);
      if (!image) {
        const { maxBytes, maxPixelsPerSide } = barberPhotoLimits;
        return json(
          {
            error: 'validation_failed',
            fields: {
              photo: `Choose a JPEG up to ${maxBytes / 1024 ** 2} MiB and ${maxPixelsPerSide} pixels per side.`,
            },
          },
          422,
        );
      }
      const path = `${barberServicePhotoBucket}/${barberServicePhotoPath(caller.userId, serviceId)}`;
      const upload = await fetcher(
        new URL(`/storage/v1/object/${path}`, baseUrl),
        {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'image/jpeg',
            'x-upsert': 'true',
          },
          body: image.bytes,
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!upload.ok) throw new Error('Service photo upload failed.');
      return json({ serviceId }, 200);
    } catch {
      edgeLog.error('service_photo.internal_error');
      return json({ error: 'internal_error' }, 500);
    }
  };
}
