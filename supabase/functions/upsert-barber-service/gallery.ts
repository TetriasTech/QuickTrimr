import { barberPhotoIdSchema, userRoleSchema } from '@quicktrimr/validation';

import {
  galleryBucket,
  mediaErrorResponse,
  profileMediaRuntime,
} from '../_shared/profiles/profile-media.ts';
import { json } from '../_shared/responses/json.mts';
import { normalizeBarberPhoto } from '../complete-barber-profile/photo.ts';

import type { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

export function createGalleryHandler(
  config: ReturnType<typeof supabaseRuntimeConfig>,
) {
  const media = profileMediaRuntime(config);
  return async (request: Request) => {
    try {
      const caller = await media.verifyRole(
        request.headers.get('authorization'),
        userRoleSchema.enum.barber,
      );
      if ('error' in caller)
        return json({ error: caller.error }, caller.status);
      const segments = new URL(request.url).pathname.split('/');
      const photoId = segments.at(-1);
      if (photoId === 'gallery' && request.method === 'GET')
        return json({ photos: await media.gallery(caller.userId, true) }, 200);
      if (photoId === 'gallery' && request.method === 'POST') {
        const image = await normalizeBarberPhoto(request);
        if (!image)
          return json(
            {
              error: 'validation_failed',
              fields: {
                photo: 'Choose a valid JPEG within the photo size limit.',
              },
            },
            422,
          );
        const upload = await media.storage(
          `object/${galleryBucket}/${caller.userId}/${image.id}.jpg`,
          {
            method: 'POST',
            headers: { 'content-type': 'image/jpeg', 'x-upsert': 'true' },
            body: image.bytes,
          },
        );
        if (!upload.ok) {
          // Storage may wrap the database trigger's conflict as a 400 or 500.
          const details = await upload.text();
          if (
            details.includes('gallery_full') ||
            details.includes('code: PT409')
          )
            return json({ error: 'gallery_full' }, 409);
          throw new Error('Gallery upload failed.');
        }
        return json({ id: image.id }, 200);
      }
      const id = barberPhotoIdSchema.safeParse(photoId);
      if (
        request.method === 'DELETE' &&
        segments.at(-2) === 'gallery' &&
        id.success
      ) {
        const result = await media.storage(
          `object/${galleryBucket}/${caller.userId}/${id.data}.jpg`,
          { method: 'DELETE' },
        );
        if (!result.ok && result.status !== 404)
          throw new Error('Gallery deletion failed.');
        return json({ id: id.data }, 200);
      }
      return json({ error: 'method_not_allowed' }, 405, {
        Allow: 'GET, POST, DELETE',
      });
    } catch (error) {
      return mediaErrorResponse(error);
    }
  };
}
