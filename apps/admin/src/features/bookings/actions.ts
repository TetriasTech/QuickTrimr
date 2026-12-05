'use server';

import {
  adminOverrideBookingStatusRequestSchema,
  adminOverrideBookingStatusResponseSchema,
} from '@quicktrimr/validation';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { createVerifiedAdminReader } from '@/lib/auth/read-provider';

import { readBookingDirectory } from './read-bookings';

export async function searchBookings(input: unknown) {
  return readBookingDirectory(input);
}

export async function overrideBookingStatus(input: unknown) {
  const provider = await createVerifiedAdminReader();
  const parsed = adminOverrideBookingStatusRequestSchema.safeParse(input);
  if (!parsed.success) return 'invalid';

  const { bookingId, toStatus, reason } = parsed.data;
  const result = await provider.rpc('admin_override_booking_status', {
    p_booking_id: bookingId,
    p_to_status: toStatus,
    p_reason: reason,
  });
  if (result.error?.code === '42501') redirect('/login?reason=expired');
  if (result.error?.code === 'PT409') {
    switch (result.error.message) {
      case 'dispute_open':
        return 'dispute_open';
      case 'invalid_status_transition':
        return 'ineligible';
      case 'transition_not_allowed':
        return 'stale';
    }
  }
  if (result.error?.code === 'PT404') return 'stale';
  if (result.error?.code === 'PT422') return 'invalid';
  const receipt = adminOverrideBookingStatusResponseSchema.safeParse(
    result.data,
  );
  if (
    result.error ||
    !receipt.success ||
    receipt.data.bookingId !== bookingId
  ) {
    return 'unavailable';
  }
  const bookingPath = `/bookings/${receipt.data.bookingId}`;
  revalidatePath(bookingPath);
  redirect(bookingPath);
}
