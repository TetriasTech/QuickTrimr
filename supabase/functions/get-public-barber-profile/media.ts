import {
  postgresUuidSchema,
  publicBarberReviewPageSchema,
  userRoleSchema,
} from '@quicktrimr/validation';
import { z } from 'zod';

import {
  mediaErrorResponse,
  profileMediaRuntime,
  reviewMediaBucket,
} from '../_shared/profiles/profile-media.ts';
import { json } from '../_shared/responses/json.mts';

import type { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

const pageRequest = z.strictObject({
  barberId: postgresUuidSchema,
  after: postgresUuidSchema.nullable().optional(),
});
const mediaRows = z.array(
  z.strictObject({
    id: postgresUuidSchema,
    displayName: z.string().nullable(),
    avatarId: postgresUuidSchema.nullable(),
    photoIds: z.array(postgresUuidSchema),
  }),
);

export function createPublicProfileMediaHandler(
  config: ReturnType<typeof supabaseRuntimeConfig>,
) {
  const media = profileMediaRuntime(config);
  return async (request: Request) => {
    if (request.method !== 'POST')
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    const input = pageRequest.safeParse(await request.json().catch(() => null));
    if (!input.success) return json({ error: 'validation_failed' }, 422);
    const auth = request.headers.get('authorization');
    try {
      const { barberId, after } = input.data;
      if (new URL(request.url).pathname.endsWith('/gallery')) {
        const caller = await media.verifyRole(auth, userRoleSchema.enum.client);
        if ('error' in caller)
          return json({ error: caller.error }, caller.status);
        return json({ photos: await media.gallery(barberId, false) }, 200);
      }
      if (!auth || !/^Bearer [^\s,]+$/i.test(auth))
        return json({ error: 'unauthenticated' }, 401);
      // The existing query checks client role, public profile eligibility and review visibility.
      const page = publicBarberReviewPageSchema
        .nullable()
        .parse(
          await media.rpc(
            'list_public_barber_reviews',
            { p_barber_id: barberId, p_after: after ?? null },
            auth,
          ),
        );
      if (!page?.items.length) return json(page, 200);
      const rows = mediaRows.parse(
        await media.rpc('review_public_media', {
          p_barber_id: barberId,
          p_review_ids: page.items.map(({ id }) => id),
        }),
      );
      const ids = rows.flatMap((row) => [
        ...row.photoIds,
        ...(row.avatarId ? [row.avatarId] : []),
      ]);
      const signed = await media.sign(
        reviewMediaBucket,
        ids.map((id) => `${id}.jpg`),
      );
      const urlById = new Map(ids.map((id, i) => [id, signed[i]]));
      const byReview = new Map(rows.map((row) => [row.id, row]));
      return json(
        publicBarberReviewPageSchema.parse({
          ...page,
          items: page.items.map((item) => {
            const row = byReview.get(item.id);
            if (!row) return item;
            return {
              ...item,
              author: row.displayName
                ? {
                    name: row.displayName,
                    photoUrl: row.avatarId
                      ? (urlById.get(row.avatarId) ?? null)
                      : null,
                  }
                : null,
              photos: row.photoIds.flatMap((id) => {
                const url = urlById.get(id);
                return url ? [url] : [];
              }),
            };
          }),
        }),
        200,
      );
    } catch (error) {
      return mediaErrorResponse(error);
    }
  };
}
