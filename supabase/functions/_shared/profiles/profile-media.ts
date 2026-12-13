import { barberPhotoIdSchema } from '@quicktrimr/validation';
import { z } from 'zod';

import { createStoredRoleVerifier } from '../auth/stored-role.ts';
import { edgeLog } from '../logging/context.ts';
import { loggedFetch } from '../logging/transport.ts';
import { json } from '../responses/json.mts';

import { signPhotoPaths } from './signed-photo.ts';

import type { supabaseRuntimeConfig } from '../services/runtime-config.ts';

export const galleryBucket = 'barber-gallery';
export const reviewMediaBucket = 'review-media';

export class ProfileMediaError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function profileMediaRuntime({
  supabaseUrl,
  anonKey,
  serviceRoleKey,
}: ReturnType<typeof supabaseRuntimeConfig>) {
  const baseUrl = new URL(supabaseUrl);
  const serviceAuth = `Bearer ${serviceRoleKey}`;
  const verifyRole = createStoredRoleVerifier({ baseUrl, anonKey });

  async function rpc(name: string, parameters: object, auth = serviceAuth) {
    const response = await loggedFetch(
      new URL('/rest/v1/rpc/' + name, baseUrl),
      {
        method: 'POST',
        headers: {
          apikey: auth === serviceAuth ? serviceRoleKey : anonKey,
          authorization: auth,
          'content-type': 'application/json',
        },
        body: JSON.stringify(parameters),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      },
    );
    const raw: unknown = await response.json();
    if (!response.ok) {
      const error = z.object({ message: z.string() }).safeParse(raw);
      throw new ProfileMediaError(
        response.status,
        error.success ? error.data.message : 'media_unavailable',
      );
    }
    return raw;
  }

  function storage(path: string, options: RequestInit = {}) {
    return loggedFetch(new URL('/storage/v1/' + path, baseUrl), {
      ...options,
      headers: {
        apikey: serviceRoleKey,
        authorization: serviceAuth,
        ...options.headers,
      },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  }

  function sign(bucket: string, paths: (string | null)[]) {
    return signPhotoPaths(
      bucket,
      paths,
      { baseUrl, serviceRoleKey, fetcher: loggedFetch },
      true,
    );
  }

  async function gallery(barberId: string, owner: boolean) {
    const ids = z.array(barberPhotoIdSchema).parse(
      await rpc('list_barber_gallery', {
        p_barber_id: barberId,
        p_owner: owner,
      }),
    );
    const urls = await sign(
      galleryBucket,
      ids.map((id) => `${barberId}/${id}.jpg`),
    );
    return ids.flatMap((id, i) => {
      const url = urls[i];
      return url ? [{ id, url }] : [];
    });
  }
  return { verifyRole, rpc, storage, sign, gallery };
}

export function mediaErrorResponse(error: unknown) {
  if (error instanceof ProfileMediaError) {
    if (error.status === 401) return json({ error: 'unauthenticated' }, 401);
    if (error.status === 403) return json({ error: 'forbidden' }, 403);
    if (error.status === 404) return json({ error: 'not_found' }, 404);
    if (error.status === 422) return json({ error: 'validation_failed' }, 422);
  }
  edgeLog.error('profile_media.internal_error');
  return json({ error: 'internal_error' }, 500);
}
