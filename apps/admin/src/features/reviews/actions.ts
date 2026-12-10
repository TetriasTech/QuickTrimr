'use server';

import {
  adminReviewConfirmationSchema,
  updateReviewAdminVisibilityResponseSchema,
} from '@quicktrimr/validation';
import { revalidatePath } from 'next/cache';

import { createVerifiedAdminReader } from '@/lib/auth/read-provider';

import { checkReviewSession } from './read-reviews';

export async function confirmReviewVisibility(input: unknown) {
  const provider = await createVerifiedAdminReader();
  const parsed = adminReviewConfirmationSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' } as const;
  const {
    request: { reviewId, visible, reason },
    expected,
  } = parsed.data;
  if (expected.reviewId !== reviewId || expected.visible === visible)
    return { status: 'invalid' } as const;
  const response = await provider.rpc('admin_confirm_review_visibility', {
    p_review_id: reviewId,
    p_visible: visible,
    p_reason: reason,
    p_expected: expected,
  });
  checkReviewSession(response);
  if (response.error?.code === 'PT409' || response.error?.code === 'PT404')
    return { status: 'stale' } as const;
  const result = updateReviewAdminVisibilityResponseSchema.safeParse(
    response.data,
  );
  if (response.error || !result.success)
    return { status: 'unavailable' } as const;
  revalidatePath('/reviews');
  revalidatePath(`/reviews/${reviewId}`);
  return { status: 'applied' } as const;
}
