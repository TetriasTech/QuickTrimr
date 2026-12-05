'use client';

// The filter and pagination interactivity submits to the guarded server action.
import {
  BOOKING_STATUS,
  BOOKING_STATUS_VALUE,
  BOOKING_TYPE,
} from '@quicktrimr/shared';
import { getBookingStatusPresentation } from '@quicktrimr/ui/presentation';
import { useState, useTransition } from 'react';

import {
  Money,
  RecordDate,
  recordLinkClass,
  StatusBadge,
} from '@/components/admin/presentation';
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '@/components/admin/states';
import { ReadOnlyTable } from '@/components/admin/table-surface';
import { Button } from '@/components/ui/button';

import { searchBookings } from './actions';
import { bookingTypeLabel } from './booking-presentation';

import type { BookingDirectoryResult } from './read-bookings';
import type { AdminListBookingsRequest } from '@quicktrimr/validation';

type FilterName = keyof Omit<AdminListBookingsRequest, 'cursor' | 'limit'>;
type Fields = Partial<Record<FilterName, string | undefined>>;
const inputClass = 'h-10 w-full rounded-md border bg-background px-3';

const fields = [
  { field: 'reference', label: 'Booking or request reference', type: 'search' },
  { field: 'clientId', label: 'Customer reference', type: 'text' },
  { field: 'barberId', label: 'Barber reference', type: 'text' },
  { field: 'from', label: 'Created from (Sydney)', type: 'date' },
  { field: 'to', label: 'Created through (Sydney)', type: 'date' },
] as const;

export function BookingDirectory({
  initial,
}: {
  initial: BookingDirectoryResult;
}) {
  const [result, setResult] = useState(initial);
  const [filters, setFilters] = useState<Fields>({});
  const [pending, startTransition] = useTransition();

  function load(draft: Fields, cursor?: string) {
    const input = Object.fromEntries(
      Object.entries(draft).map(([key, value]) => [
        key,
        value?.trim() || undefined,
      ]),
    );
    startTransition(async () =>
      setResult(await searchBookings({ ...input, cursor })),
    );
  }
  function change(field: FilterName, value: string) {
    setFilters((current) => ({ ...current, [field]: value }));
  }
  function navigate(next: boolean) {
    if (result.status !== 'ready') return;
    setFilters(result.filters);
    load(
      result.filters,
      next ? (result.page.nextCursor ?? undefined) : undefined,
    );
  }
  function filterAwaitingPayment() {
    const draft = {
      ...filters,
      statusFilter: BOOKING_STATUS_VALUE.ACCEPTED_PENDING_PAYMENT,
    };
    setFilters(draft);
    load(draft);
  }

  return (
    <div className="space-y-4">
      <form
        method="post"
        aria-label="Search bookings"
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending) load(filters);
        }}
        className="space-y-3"
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {fields.map(({ field, label, type }) => (
            <label
              key={field}
              className="flex min-w-0 flex-col gap-1 text-sm font-medium"
            >
              {label}
              <input
                type={type}
                value={filters[field] ?? ''}
                onChange={(event) => change(field, event.target.value)}
                className={inputClass}
              />
            </label>
          ))}
          <div className="flex flex-col gap-1 text-sm font-medium">
            <label htmlFor="booking-status">Status</label>
            <select
              id="booking-status"
              value={filters.statusFilter ?? ''}
              onChange={(event) => change('statusFilter', event.target.value)}
              className={inputClass}
            >
              <option value="">Any status</option>
              {BOOKING_STATUS.map((status) => (
                <option key={status} value={status}>
                  {getBookingStatusPresentation(status).label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1 text-sm font-medium">
            <label htmlFor="booking-type">Booking type</label>
            <select
              id="booking-type"
              value={filters.bookingType ?? ''}
              onChange={(event) => change('bookingType', event.target.value)}
              className={inputClass}
            >
              <option value="">Any booking type</option>
              {BOOKING_TYPE.map((type) => (
                <option key={type} value={type}>
                  {bookingTypeLabel[type]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={pending}>
            Apply filters
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={filterAwaitingPayment}
          >
            Awaiting payment
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => {
              setFilters({});
              load({});
            }}
          >
            Clear filters
          </Button>
        </div>
      </form>
      {pending ? (
        <LoadingState label="Loading bookings…" />
      ) : result.status === 'invalid' ? (
        <ErrorState
          title="Filters could not be applied"
          description="Use full references and check the creation date range."
        />
      ) : result.status === 'unavailable' ? (
        <ErrorState title="Could not load bookings" />
      ) : (
        <>
          {result.page.results.length ? (
            <ReadOnlyTable
              caption="Booking directory"
              columns={[
                'Booking reference',
                'Status',
                'Type',
                'Created (Sydney)',
                'Scheduled (Sydney)',
                'Gross',
              ]}
              rows={result.page.results.map((row) => ({
                key: row.bookingId,
                cells: [
                  <a
                    key="booking"
                    className={recordLinkClass}
                    href={`/bookings/${row.bookingId}`}
                  >
                    {row.bookingId}
                  </a>,
                  <StatusBadge
                    key="status"
                    kind="booking"
                    status={row.status}
                  />,
                  bookingTypeLabel[row.bookingType],
                  <RecordDate key="created" value={row.createdAt} />,
                  row.scheduledFor ? (
                    <RecordDate key="scheduled" value={row.scheduledFor} />
                  ) : (
                    '—'
                  ),
                  <Money key="gross" amount={row.grossCents} />,
                ],
              }))}
            />
          ) : (
            <EmptyState
              title="No bookings found"
              description="Try a different reference or filter."
            />
          )}
          {(result.cursor || result.page.nextCursor) && (
            <nav className="flex gap-2" aria-label="Booking pages">
              {result.cursor && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => navigate(false)}
                >
                  First page
                </Button>
              )}
              {result.page.nextCursor && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => navigate(true)}
                >
                  Next page
                </Button>
              )}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
