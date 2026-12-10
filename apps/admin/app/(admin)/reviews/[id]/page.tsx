import Link from 'next/link';

import { DetailPanel, PageHeader } from '@/components/admin/layout';
import { RecordDate, recordLinkClass } from '@/components/admin/presentation';
import { ErrorState } from '@/components/admin/states';
import { BookingFacts } from '@/features/bookings/booking-presentation';
import { ModerationConfirmation } from '@/features/reviews/moderation-confirmation';
import { readReviewPreview } from '@/features/reviews/read-reviews';

export default async function ReviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const data = await readReviewPreview(id);
  return (
    <>
      <Link href="/reviews" className={recordLinkClass} prefetch={false}>
        Reviews
      </Link>
      {data ? (
        <>
          <PageHeader title="Review details" description={data.reviewId} />
          <DetailPanel title="Submitted review">
            <BookingFacts
              rows={[
                [
                  'Rating',
                  `${data.review.rating} ${data.review.rating === 1 ? 'star' : 'stars'}`,
                ],
                ['Visibility', data.visible ? 'Visible' : 'Hidden'],
                [
                  'Submitted (Sydney)',
                  <RecordDate key="date" value={data.review.createdAt} />,
                ],
                [
                  'Booking',
                  <Link
                    key="booking"
                    href={`/bookings/${data.review.bookingId}`}
                    prefetch={false}
                    className={recordLinkClass}
                  >
                    {data.review.bookingId}
                  </Link>,
                ],
                [
                  'Barber',
                  <Link
                    key="barber"
                    href={`/barbers/${data.review.barberId}`}
                    prefetch={false}
                    className={recordLinkClass}
                  >
                    {data.review.barberId}
                  </Link>,
                ],
                [
                  'Customer',
                  <Link
                    key="client"
                    href={`/clients/${data.review.clientId}`}
                    prefetch={false}
                    className={recordLinkClass}
                  >
                    {data.review.clientId}
                  </Link>,
                ],
              ]}
            />
            <p className="mt-4 whitespace-pre-wrap break-words text-sm">
              {data.review.text || 'Rating only'}
            </p>
          </DetailPanel>
          <DetailPanel title="Moderation">
            <ModerationConfirmation
              preview={{
                reviewId: data.reviewId,
                visible: data.visible,
                before: data.before,
                after: data.after,
              }}
            />
          </DetailPanel>
        </>
      ) : (
        <ErrorState
          title="Could not load review"
          action={
            <Link
              href={`/reviews/${id}`}
              prefetch={false}
              className={recordLinkClass}
            >
              Reload review
            </Link>
          }
        />
      )}
    </>
  );
}
