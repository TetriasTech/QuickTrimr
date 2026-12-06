import { ErrorState } from '@/components/admin/states';
import { BookingDirectoryLink } from '@/features/bookings/booking-presentation';
import { BookingDetail } from '@/features/bookings/detail-screen';
import { readBookingDetail } from '@/features/bookings/read-bookings';

export default async function BookingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ bookingId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ bookingId }, { section, cursor }] = await Promise.all([
    params,
    searchParams,
  ]);
  const result = await readBookingDetail({ bookingId, section, cursor });
  if (result.status === 'ready')
    return (
      <BookingDetail
        detail={result.detail}
        hasCursor={Boolean(result.cursor)}
        cancellationImpact={result.cancellationImpact}
      />
    );
  return (
    <ErrorState
      title={
        result.status === 'invalid'
          ? 'Invalid booking page'
          : 'Could not load booking'
      }
      action={<BookingDirectoryLink />}
    />
  );
}
