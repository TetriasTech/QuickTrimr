import 'server-only';
import {
  adminCancellationImpactSchema,
  adminGetBookingDetailRequestSchema,
  adminGetBookingDetailResponseSchema,
  adminListBookingsRequestSchema,
  adminListBookingsResponseSchema,
} from '@quicktrimr/validation';
import { notFound, redirect } from 'next/navigation';

import { createVerifiedAdminReader } from '@/lib/auth/read-provider';

export async function readBookingDirectory(input: unknown) {
  const provider = await createVerifiedAdminReader();
  const parsed = adminListBookingsRequestSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' } as const;

  const {
    reference,
    statusFilter,
    bookingType,
    clientId,
    barberId,
    from,
    to,
    cursor,
    limit,
  } = parsed.data;
  const result = await provider.rpc('admin_list_bookings', {
    p_reference: reference ?? null,
    p_status: statusFilter ?? null,
    p_type: bookingType ?? null,
    p_client_id: clientId ?? null,
    p_barber_id: barberId ?? null,
    p_from: from ?? null,
    p_to: to ?? null,
    p_cursor: cursor ?? null,
    p_limit: limit ?? null,
  });
  if (result.error?.code === '42501') redirect('/login?reason=expired');
  if (result.error?.code === 'PT422') return { status: 'invalid' } as const;
  if (result.error) return { status: 'unavailable' } as const;

  const page = adminListBookingsResponseSchema.safeParse(result.data);
  if (!page.success) return { status: 'unavailable' } as const;
  return {
    status: 'ready',
    page: page.data,
    filters: {
      reference,
      statusFilter,
      bookingType,
      clientId,
      barberId,
      from,
      to,
    },
    cursor,
  } as const;
}
export type BookingDirectoryResult = Awaited<
  ReturnType<typeof readBookingDirectory>
>;

export async function readBookingDetail(input: unknown) {
  const provider = await createVerifiedAdminReader();
  const parsed = adminGetBookingDetailRequestSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' } as const;

  const { bookingId, section, cursor } = parsed.data;
  const result = await provider.rpc('admin_get_booking_detail', {
    p_booking_id: bookingId,
    p_section: section ?? 'history',
    p_cursor: cursor ?? null,
  });
  if (result.error?.code === '42501') redirect('/login?reason=expired');
  if (result.error?.code === 'PT404') notFound();
  if (result.error?.code === 'PT422') return { status: 'invalid' } as const;
  if (result.error) return { status: 'unavailable' } as const;

  const detail = adminGetBookingDetailResponseSchema.safeParse(result.data);
  if (!detail.success) return { status: 'unavailable' } as const;
  let cancellationImpact;
  if (detail.data.cancellation) {
    const response = await provider.rpc('admin_booking_cancellation_impact', {
      p_booking_id: bookingId,
    });
    if (response.status === 401 || response.error?.code === '42501')
      redirect('/login?reason=expired');
    const impact = adminCancellationImpactSchema.safeParse(response.data);
    cancellationImpact = impact.success && !response.error ? impact.data : null;
  }
  return {
    status: 'ready',
    detail: detail.data,
    cursor,
    cancellationImpact,
  } as const;
}
