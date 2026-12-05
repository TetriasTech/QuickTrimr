import { PageHeader } from '@/components/admin/layout';
import { BookingDirectory } from '@/features/bookings/directory-screen';
import { readBookingDirectory } from '@/features/bookings/read-bookings';

export default async function BookingsPage() {
  const initial = await readBookingDirectory({});
  return (
    <>
      <PageHeader
        title="Bookings"
        description="Find bookings and review status history, payments and refunds."
      />
      <BookingDirectory initial={initial} />
    </>
  );
}
