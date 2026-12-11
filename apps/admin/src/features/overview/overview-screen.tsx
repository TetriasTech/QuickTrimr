import { ADMIN_OVERVIEW_ATTENTION_KINDS } from '@quicktrimr/shared';
import Link from 'next/link';

import { PageHeader } from '@/components/admin/layout';
import { recordLinkClass, StatusBadge } from '@/components/admin/presentation';
import { EmptyState, ErrorState } from '@/components/admin/states';
import { Button } from '@/components/ui/button';

import type {
  AdminOverviewAttentionKind,
  AdminViewPlatformAnalyticsResponse,
  latestDisputeNoticeResponseSchema,
} from '@quicktrimr/validation';

type Overview = AdminViewPlatformAnalyticsResponse;
type Notice = ReturnType<
  typeof latestDisputeNoticeResponseSchema.parse
>['notice'];
const countFormat = new Intl.NumberFormat('en-AU');

const queues = {
  awaiting_capture: {
    label: 'Bookings awaiting capture',
    count: 'acceptedPendingPaymentCount',
    kind: 'booking',
  },
  failed_capture: {
    label: 'Failed payment captures',
    count: 'captureFailedCount',
    kind: 'payment',
  },
  open_disputes: {
    label: 'Open disputes',
    count: 'openDisputeCount',
    kind: 'dispute',
  },
  failed_payouts: {
    label: 'Failed payout items',
    count: 'failedPayoutItemCount',
    kind: 'payout',
  },
} as const satisfies Record<
  AdminOverviewAttentionKind,
  {
    label: string;
    count: keyof Overview;
    kind: 'booking' | 'payment' | 'dispute' | 'payout';
  }
>;

function overviewHref(
  range: Overview['range'],
  attention?: AdminOverviewAttentionKind,
  cursor?: NonNullable<NonNullable<Overview['attention']>['nextCursor']>,
) {
  const params = new URLSearchParams({ from: range.from, to: range.to });
  if (attention) params.set('attention', attention);
  if (cursor) {
    params.set('afterAt', cursor.createdAt);
    params.set('afterId', cursor.reference);
  }
  return `/?${params}${attention ? '#attention-items' : ''}`;
}

function StatusCounts({
  heading,
  kind,
  rows,
}: {
  heading: string;
  kind: 'payment' | 'earning';
  rows: Overview['paymentCounts'] | Overview['earningCounts'];
}) {
  return (
    <section className="min-w-0 rounded-xl border bg-card p-5">
      <h3 className="font-semibold">{heading}</h3>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          No records in this date range.
        </p>
      ) : (
        <dl className="mt-2 divide-y">
          {rows.map(({ status, count }) => (
            <div
              key={status}
              className="flex items-center justify-between gap-4 py-2"
            >
              <dt>
                <StatusBadge kind={kind} status={status} />
              </dt>
              <dd className="font-semibold tabular-nums">
                {countFormat.format(count)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function DateRange({
  range,
  from,
  to,
}: {
  range?: Overview['range'];
  from?: string | undefined;
  to?: string | undefined;
}) {
  return (
    <form
      action="/"
      method="get"
      className="flex flex-wrap items-end gap-3"
      aria-label="Payment and earning date range"
    >
      <label className="flex flex-col gap-1 text-sm font-medium">
        Start date
        <input
          className="h-10 rounded-md border bg-background px-3"
          type="date"
          name="from"
          required
          defaultValue={range?.from ?? from}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        End date
        <input
          className="h-10 rounded-md border bg-background px-3"
          type="date"
          name="to"
          required
          defaultValue={range?.to ?? to}
        />
      </label>
      <Button type="submit">Apply date range</Button>
      <Link
        prefetch={false}
        href="/"
        className="rounded-md px-3 py-2 text-sm font-medium underline underline-offset-4"
      >
        Reset dates
      </Link>
    </form>
  );
}

export function OverviewInvalidRange({
  message,
  from,
  to,
}: {
  message: string;
  from: string | undefined;
  to: string | undefined;
}) {
  return (
    <>
      <PageHeader title="Operations overview" />
      <ErrorState title="Overview filter unavailable" description={message} />
      <DateRange from={from} to={to} />
    </>
  );
}

export function OverviewScreen({
  overview,
  notice,
  payoutNoticeAt,
}: {
  overview: Overview;
  notice: Notice;
  payoutNoticeAt: string | null;
}) {
  const { range, attention } = overview;
  const dateFormat = new Intl.DateTimeFormat('en-AU', {
    timeZone: range.timezone,
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const metrics = [
    ['Customers', overview.clientCount],
    ['Barbers', overview.barberCount],
    ['Active bookings', overview.activeBookingCount],
    ['Open disputes', overview.openDisputeCount],
  ] as const;

  return (
    <>
      <PageHeader
        title="Operations overview"
        description="Current marketplace activity and items needing attention."
      />
      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map(([label, value]) => (
          <div key={label} className="rounded-xl border bg-card p-5">
            <dt className="text-sm font-medium text-muted-foreground">
              {label}
            </dt>
            <dd className="mt-1 text-3xl font-semibold tabular-nums">
              {countFormat.format(value)}
            </dd>
          </div>
        ))}
      </dl>
      <section className="space-y-3" aria-labelledby="attention-heading">
        <h2 id="attention-heading" className="text-xl font-semibold">
          Needs attention
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {ADMIN_OVERVIEW_ATTENTION_KINDS.map((key) => {
            const queue = queues[key];
            return (
              <li key={key}>
                <Link
                  prefetch={false}
                  href={overviewHref(range, key)}
                  aria-current={
                    attention?.kind === key ? 'location' : undefined
                  }
                  className="flex items-center justify-between gap-3 rounded-lg border bg-card p-4 hover:bg-muted aria-current:border-primary"
                >
                  <span className="text-sm font-medium">{queue.label}</span>
                  <span className="flex items-center gap-3 font-semibold tabular-nums">
                    {countFormat.format(overview[queue.count])}
                    <span aria-hidden="true" className="text-muted-foreground">
                      ›
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
        {notice ? (
          <section
            aria-labelledby="latest-dispute-notice"
            className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-3 text-sm"
          >
            <h3 id="latest-dispute-notice" className="font-semibold">
              Latest active dispute
            </h3>
            <StatusBadge kind="dispute" status={notice.status} />
            <Link
              prefetch={false}
              href={`/disputes/${notice.disputeId}`}
              className={`font-mono text-xs break-all ${recordLinkClass}`}
            >
              {notice.disputeId}
            </Link>
          </section>
        ) : (
          <h3 className="text-sm text-muted-foreground">
            No active dispute notices
          </h3>
        )}
        {payoutNoticeAt ? (
          <section
            aria-labelledby="latest-payout-notice"
            className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-3 text-sm"
          >
            <h3 id="latest-payout-notice" className="font-semibold">
              Latest recorded payout alert
            </h3>
            <time dateTime={payoutNoticeAt}>
              {dateFormat.format(new Date(payoutNoticeAt))}
            </time>
            <Link
              prefetch={false}
              href="/payouts/attention"
              className={recordLinkClass}
            >
              Review payout actions
            </Link>
          </section>
        ) : null}
      </section>
      {attention ? (
        <section
          id="attention-items"
          className="space-y-3 rounded-xl border bg-card p-5"
          aria-labelledby="attention-items-heading"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="attention-items-heading" className="text-xl font-semibold">
              {queues[attention.kind].label}
            </h2>
            <Link
              prefetch={false}
              href={overviewHref(range)}
              className="text-sm underline underline-offset-4"
            >
              Close list
            </Link>
          </div>
          {attention.rows.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-2 py-2">
                      Reference
                    </th>
                    <th scope="col" className="px-2 py-2">
                      Status
                    </th>
                    <th scope="col" aria-sort="ascending" className="px-2 py-2">
                      Created
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {attention.rows.map((row) => (
                    <tr key={row.reference}>
                      <td className="px-2 py-2 font-mono text-xs break-all">
                        {row.reference}
                      </td>
                      <td className="px-2 py-2">
                        <StatusBadge
                          kind={queues[attention.kind].kind}
                          status={row.status}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <time dateTime={row.createdAt}>
                          {dateFormat.format(new Date(row.createdAt))}
                        </time>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="No items on this page" />
          )}
          {attention.nextCursor ? (
            <Link
              prefetch={false}
              href={overviewHref(range, attention.kind, attention.nextCursor)}
              className="inline-block py-2 text-sm font-medium underline underline-offset-4"
            >
              Next page
            </Link>
          ) : null}
        </section>
      ) : null}
      <section className="space-y-3" aria-labelledby="period-heading">
        <h2 id="period-heading" className="text-xl font-semibold">
          Payments and earnings
        </h2>
        <p className="text-sm text-muted-foreground">
          Counts by current status for records created in the selected Sydney
          dates. Up to {range.maxDays} days.
        </p>
        <DateRange range={range} />
        <div className="grid gap-3 md:grid-cols-2">
          <StatusCounts
            heading="Payments"
            kind="payment"
            rows={overview.paymentCounts}
          />
          <StatusCounts
            heading="Earnings"
            kind="earning"
            rows={overview.earningCounts}
          />
        </div>
      </section>
    </>
  );
}
