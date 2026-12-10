import { reviewStars } from '@quicktrimr/shared';
import Link from 'next/link';

import { PageHeader } from '@/components/admin/layout';
import { RecordDate, recordLinkClass } from '@/components/admin/presentation';
import { EmptyState, ErrorState } from '@/components/admin/states';
import { ReadOnlyTable } from '@/components/admin/table-surface';
import { Button } from '@/components/ui/button';
import { readReviews } from '@/features/reviews/read-reviews';

import type { ReviewQuery } from '@/features/reviews/read-reviews';

const field =
  'min-h-10 w-full rounded-md border bg-background px-3 py-2 text-sm';
const path = '/reviews';
const ratingOptions = Array.from(
  { length: reviewStars.max / reviewStars.step },
  (_, i) => (i + 1) * reviewStars.step,
);

export default async function ReviewsPage({
  searchParams,
}: {
  searchParams: Promise<ReviewQuery>;
}) {
  const raw = await searchParams;
  const data = await readReviews(raw);
  const value = (key: string) => (typeof raw[key] === 'string' ? raw[key] : '');
  const filters = new URLSearchParams();
  for (const key of ['barberId', 'clientId', 'rating', 'visibility']) {
    const current = value(key);
    if (current) filters.set(key, current);
  }
  const next = new URLSearchParams(filters);
  if (data?.nextCursor) {
    next.set('before', data.nextCursor.createdAt);
    next.set('beforeId', data.nextCursor.id);
  }
  return (
    <>
      <PageHeader title="Reviews" />
      <form
        action={path}
        method="get"
        aria-label="Filter reviews"
        className="space-y-3 rounded-xl border bg-card p-4"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1 text-sm font-medium">
            <label htmlFor="barber-id">Barber reference</label>
            <input
              id="barber-id"
              name="barberId"
              className={field}
              defaultValue={value('barberId')}
            />
          </div>
          <div className="grid gap-1 text-sm font-medium">
            <label htmlFor="client-id">Customer reference</label>
            <input
              id="client-id"
              name="clientId"
              className={field}
              defaultValue={value('clientId')}
            />
          </div>
          <div className="grid gap-1 text-sm font-medium">
            <label htmlFor="review-rating">Rating</label>
            <select
              id="review-rating"
              name="rating"
              className={field}
              defaultValue={value('rating')}
            >
              <option value="">Any rating</option>
              {ratingOptions.map((rating) => (
                <option key={rating} value={rating}>
                  {rating} {rating === 1 ? 'star' : 'stars'}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1 text-sm font-medium">
            <label htmlFor="review-visibility">Visibility</label>
            <select
              id="review-visibility"
              name="visibility"
              className={field}
              defaultValue={value('visibility')}
            >
              <option value="">All reviews</option>
              <option value="visible">Visible</option>
              <option value="hidden">Hidden</option>
            </select>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit">Apply filters</Button>
          <Link href={path} prefetch={false} className={recordLinkClass}>
            Clear filters
          </Link>
        </div>
      </form>
      {data ? (
        <>
          {data.rows.length ? (
            <ReadOnlyTable
              caption="Submitted reviews"
              columns={[
                'Submitted (Sydney)',
                'Rating',
                'Visibility',
                'Review',
                'Barber',
                'Customer',
                'Booking',
              ]}
              rows={data.rows.map((review) => ({
                key: review.id,
                cells: [
                  <RecordDate key="date" value={review.createdAt} />,
                  `${review.rating} ${review.rating === 1 ? 'star' : 'stars'}`,
                  review.visible ? 'Visible' : 'Hidden',
                  <Link
                    key="review"
                    href={`/reviews/${review.id}`}
                    prefetch={false}
                    className={recordLinkClass}
                  >
                    <span className="line-clamp-2 min-w-36 break-words">
                      {review.text || 'Rating only'}
                    </span>
                  </Link>,
                  <Link
                    key="barber"
                    href={`/barbers/${review.barberId}`}
                    prefetch={false}
                    className={recordLinkClass}
                  >
                    {review.barberId}
                  </Link>,
                  <Link
                    key="customer"
                    href={`/clients/${review.clientId}`}
                    prefetch={false}
                    className={recordLinkClass}
                  >
                    {review.clientId}
                  </Link>,
                  <Link
                    key="booking"
                    href={`/bookings/${review.bookingId}`}
                    prefetch={false}
                    className={recordLinkClass}
                  >
                    {review.bookingId}
                  </Link>,
                ],
              }))}
            />
          ) : (
            <EmptyState title="No reviews match these filters" />
          )}
          {(data.query.before || data.nextCursor) && (
            <nav aria-label="Review pages" className="flex gap-4">
              {data.query.before && (
                <Link
                  href={`${path}?${filters}`}
                  prefetch={false}
                  className={recordLinkClass}
                >
                  First page
                </Link>
              )}
              {data.nextCursor && (
                <Link
                  href={`${path}?${next}`}
                  prefetch={false}
                  className={recordLinkClass}
                >
                  Next page
                </Link>
              )}
            </nav>
          )}
        </>
      ) : (
        <ErrorState
          title="Could not load reviews"
          description="Check the filters or try again."
          action={
            <Link href={path} prefetch={false} className={recordLinkClass}>
              Reset review list
            </Link>
          }
        />
      )}
    </>
  );
}
