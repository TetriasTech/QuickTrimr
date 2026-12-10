import 'server-only';

import {
  adminReviewDirectorySchema,
  adminReviewPreviewSchema,
  adminReviewQuery,
  postgresUuidSchema,
} from '@quicktrimr/validation';
import { notFound, redirect } from 'next/navigation';

import { createVerifiedAdminReader } from '@/lib/auth/read-provider';

export type ReviewQuery = Record<string, string | string[] | undefined>;

export function checkReviewSession(response: {
  status: number;
  error: { code: string } | null;
}) {
  if (response.status === 401 || response.error?.code === '42501')
    redirect('/login?reason=expired');
}

export async function readReviews(query: ReviewQuery) {
  const provider = await createVerifiedAdminReader();
  const parsed = adminReviewQuery.safeParse(
    Object.fromEntries(
      Object.entries(query).filter(([, value]) => value !== ''),
    ),
  );
  if (!parsed.success) return null;
  const { barberId, clientId, rating, visibility, before, beforeId } =
    parsed.data;
  const response = await provider.rpc('admin_list_reviews', {
    p_barber_id: barberId ?? null,
    p_client_id: clientId ?? null,
    p_rating: rating ?? null,
    p_visible: visibility ? visibility === 'visible' : null,
    p_before: before ?? null,
    p_before_id: beforeId ?? null,
  });
  checkReviewSession(response);
  const result = adminReviewDirectorySchema.safeParse(response.data);
  return !response.error && result.success
    ? { ...result.data, query: parsed.data }
    : null;
}

export async function readReviewPreview(id: string) {
  const provider = await createVerifiedAdminReader();
  if (!postgresUuidSchema.safeParse(id).success) notFound();
  const response = await provider.rpc('admin_preview_review_visibility', {
    p_review_id: id,
  });
  checkReviewSession(response);
  if (response.error?.code === 'PT404') notFound();
  const result = adminReviewPreviewSchema.safeParse(response.data);
  return !response.error && result.success ? result.data : null;
}
