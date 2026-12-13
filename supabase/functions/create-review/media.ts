import { barberPhotoLimits, reviewMaxPhotos } from '@quicktrimr/shared';
import { postgresUuidSchema } from '@quicktrimr/validation';
import { z } from 'zod';

import { edgeLog } from '../_shared/logging/context.ts';
import {
  mediaErrorResponse,
  profileMediaRuntime,
  reviewMediaBucket,
} from '../_shared/profiles/profile-media.ts';
import { json } from '../_shared/responses/json.mts';
import { normalizeBarberPhoto } from '../complete-barber-profile/photo.ts';

import type { ReviewAttachmentSupport } from '../_shared/bookings/review-handler.ts';
import type { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

const jpegType = 'image/jpeg';
const maxMultipartBytes =
  reviewMaxPhotos * barberPhotoLimits.maxBytes + 16 * 1024;
const publicationRequest = z.strictObject({
  bookingId: postgresUuidSchema,
  publish: z.boolean(),
});

export async function readReviewForm(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('multipart/form-data'))
    return {
      body: (await request.json().catch(() => null)) as unknown,
      files: [],
    };
  if (
    !request.body ||
    Number(request.headers.get('content-length')) > maxMultipartBytes
  )
    return null;
  const stream = request.body.getReader();
  const chunks: BlobPart[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await stream.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > maxMultipartBytes) {
        await stream.cancel();
        return null;
      }
      chunks.push(new Uint8Array(next.value));
    }
  } finally {
    stream.releaseLock();
  }
  try {
    const form = await new Response(new Blob(chunks), {
      headers: request.headers,
    }).formData();
    const files = form.getAll('photo');
    const raw = form.get('review');
    if (
      typeof raw !== 'string' ||
      files.length > reviewMaxPhotos ||
      !files.every(
        (file): file is File =>
          file instanceof File &&
          file.type === jpegType &&
          file.size <= barberPhotoLimits.maxBytes,
      )
    )
      return null;
    return { body: JSON.parse(raw) as unknown, files };
  } catch {
    return null;
  }
}

export function createReviewMedia(
  config: ReturnType<typeof supabaseRuntimeConfig>,
) {
  const media = profileMediaRuntime(config);

  async function put(id: string, bytes: Uint8Array<ArrayBuffer>) {
    const uploaded = await media.storage(
      `object/${reviewMediaBucket}/${id}.jpg`,
      {
        method: 'POST',
        headers: { 'content-type': jpegType },
        body: bytes,
      },
    );
    if (!uploaded.ok) throw new Error('Review photo upload failed.');
  }

  async function remove(ids: string[]) {
    if (!ids.length) return;
    const result = await media
      .storage(`object/${reviewMediaBucket}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prefixes: ids.map((id) => `${id}.jpg`) }),
      })
      .catch(() => null);
    if (!result?.ok) edgeLog.error('review_media.cleanup_failed');
  }

  async function copyAvatar(clientId: string, ids: string[]) {
    const response = await media.storage(
      `object/authenticated/client-avatars/${clientId}/avatar.jpg`,
    );
    if (response.status === 404) return null;
    // Some Storage releases return 400 with an object-not-found error.
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      if (
        failure?.statusCode === '404' ||
        failure?.error === 'not_found' ||
        failure?.message === 'Object not found'
      )
        return null;
      throw new Error('Reviewer avatar read failed.');
    }
    const image = await normalizeBarberPhoto(
      new Request(response.url, {
        method: 'POST',
        headers: { 'content-type': jpegType },
        body: await response.blob(),
      }),
    );
    if (!image) return null;
    const id = crypto.randomUUID();
    ids.push(id);
    await put(id, image.bytes);
    return id;
  }

  const prepare: ReviewAttachmentSupport['prepare'] = async (
    clientId,
    files,
    publishAuthor,
  ) => {
    const ids: string[] = [];
    const photoIds: string[] = [];
    try {
      for (const file of files) {
        const image = await normalizeBarberPhoto(
          new Request(config.supabaseUrl, {
            method: 'POST',
            headers: { 'content-type': jpegType },
            body: file,
          }),
        );
        if (!image) {
          await remove(ids);
          return null;
        }
        const id = crypto.randomUUID();
        ids.push(id);
        await put(id, image.bytes);
        photoIds.push(id);
      }
      const avatarId = publishAuthor ? await copyAvatar(clientId, ids) : null;
      return { photoIds, avatarId, discard: () => remove(ids) };
    } catch (error) {
      await remove(ids);
      throw error;
    }
  };

  async function updateAuthor(request: Request) {
    if (request.method !== 'POST')
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    const authorization = request.headers.get('authorization');
    if (!authorization || !/^Bearer [^\s,]+$/i.test(authorization))
      return json({ error: 'unauthenticated' }, 401);
    const parsed = publicationRequest.safeParse(
      await request.json().catch(() => null),
    );
    if (!parsed.success) return json({ error: 'validation_failed' }, 422);
    const { bookingId, publish } = parsed.data;
    const uploaded: string[] = [];
    let committing = false;
    try {
      const { clientId, reviewId } = z
        .object({
          clientId: postgresUuidSchema,
          reviewId: postgresUuidSchema.nullable(),
        })
        .parse(
          await media.rpc(
            'read_booking_review_state',
            { p_booking_id: bookingId },
            authorization,
          ),
        );
      if (!reviewId) return json({ error: 'not_found' }, 404);
      const avatar = publish ? await copyAvatar(clientId, uploaded) : null;
      committing = true;
      const result = z
        .strictObject({
          published: z.boolean(),
          previousAvatar: postgresUuidSchema.nullable(),
        })
        .parse(
          await media.rpc('set_review_author', {
            p_client_id: clientId,
            p_booking_id: bookingId,
            p_publish: publish,
            p_avatar_id: avatar,
          }),
        );
      // The review now points to the new copy. Revoke the previous image as well as consent.
      await remove([
        ...(result.previousAvatar ? [result.previousAvatar] : []),
        ...(result.published ? [] : uploaded),
      ]);
      return json({ published: result.published }, 200);
    } catch (error) {
      if (!committing) await remove(uploaded);
      return mediaErrorResponse(error);
    }
  }
  return { read: readReviewForm, prepare, updateAuthor };
}
