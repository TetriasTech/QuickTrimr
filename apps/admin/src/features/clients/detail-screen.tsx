import { ADMIN_CLIENT_SECTIONS, BOOKING_TYPE_VALUE } from '@quicktrimr/shared';

import { DetailPanel, PageHeader } from '@/components/admin/layout';
import { Money, StatusBadge } from '@/components/admin/presentation';
import { EmptyState } from '@/components/admin/states';
import { ReadOnlyTable } from '@/components/admin/table-surface';

import {
  CustomerDate,
  CustomerDirectoryLink,
  customerLinkClass,
} from './customer-presentation';

import type { AdminReadClientDetailResponse } from '@quicktrimr/validation';
import type { ReactNode } from 'react';

type Detail = AdminReadClientDetailResponse;

const sections = {
  addresses: { label: 'Addresses', columns: ['Label', 'Address', 'Status'] },
  bookings: { label: 'Bookings', columns: ['Type', 'Status'] },
  payments: { label: 'Payments', columns: ['Status', 'Gross', 'Refunded'] },
  disputes: { label: 'Disputes', columns: ['Status'] },
  reviews: { label: 'Reviews', columns: ['Rating', 'Visibility'] },
};

function historyRows(detail: Detail) {
  function row(item: Detail['rows'][number], ...cells: ReactNode[]) {
    return {
      key: item.reference,
      cells: [
        ...cells,
        <CustomerDate key="date" value={item.createdAt} />,
        <span key="reference" className="font-mono text-xs">
          {item.reference}
        </span>,
      ],
    };
  }
  switch (detail.section) {
    case 'addresses':
      return detail.rows.map((item) =>
        row(
          item,
          item.label || 'Saved address',
          <div key="address">
            <div>
              {[item.unit, item.street].filter(Boolean).join(' / ') ||
                'Unavailable'}
            </div>
            <div>
              {[item.locality, item.state, item.postcode]
                .filter(Boolean)
                .join(' ')}
            </div>
          </div>,
          item.archived ? 'Archived' : 'Active',
        ),
      );
    case 'bookings':
      return detail.rows.map((item) =>
        row(
          item,
          item.type === BOOKING_TYPE_VALUE.SCHEDULED
            ? 'Scheduled'
            : 'Available Now',
          <StatusBadge key="status" kind="booking" status={item.status} />,
        ),
      );
    case 'payments':
      return detail.rows.map((item) =>
        row(
          item,
          <StatusBadge key="status" kind="payment" status={item.status} />,
          <Money key="gross" amount={item.grossCents} />,
          <Money key="refund" amount={item.refundedCents} />,
        ),
      );
    case 'disputes':
      return detail.rows.map((item) =>
        row(
          item,
          <StatusBadge key="status" kind="dispute" status={item.status} />,
        ),
      );
    case 'reviews':
      return detail.rows.map((item) =>
        row(
          item,
          item.rating === null ? 'Unavailable' : `${item.rating} / 5`,
          item.visible ? 'Visible' : 'Hidden',
        ),
      );
  }
}

function sectionHref(
  reference: string,
  section: Detail['section'],
  cursor?: NonNullable<Detail['nextCursor']>,
) {
  const params = new URLSearchParams({ section });
  if (cursor) {
    params.set('afterAt', cursor.createdAt);
    params.set('afterId', cursor.reference);
  }
  return `/clients/${reference}?${params}#customer-history`;
}

export function ClientDetail({
  detail,
  hasCursor,
}: {
  detail: Detail;
  hasCursor: boolean;
}) {
  const { profile, section, nextCursor } = detail;
  const selected = sections[section];
  const details = [
    ['Email', profile.email ?? 'Unavailable'],
    ['Mobile', profile.mobile ?? 'Unavailable'],
    ['Joined (Sydney)', <CustomerDate key="joined" value={profile.joinedAt} />],
    ['Setup', profile.onboardingComplete ? 'Complete' : 'Incomplete'],
    ['Reference', profile.reference],
  ] as const;

  return (
    <>
      <CustomerDirectoryLink />
      <PageHeader title={profile.displayName ?? 'Unnamed customer'} />
      <DetailPanel title="Profile">
        <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {details.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="mt-1 text-sm wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
      </DetailPanel>
      <section
        className="space-y-4"
        id="customer-history"
        aria-labelledby="customer-history-title"
      >
        <h2 id="customer-history-title" className="text-lg font-semibold">
          Customer history
        </h2>
        <nav
          className="flex flex-wrap gap-2"
          aria-label="Customer history sections"
        >
          {ADMIN_CLIENT_SECTIONS.map((item) => (
            <a
              key={item}
              href={sectionHref(profile.reference, item)}
              aria-current={item === section ? 'page' : undefined}
              className="rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:border-primary aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground"
            >
              {sections[item].label}
            </a>
          ))}
        </nav>
        {detail.rows.length > 0 ? (
          <ReadOnlyTable
            caption={selected.label}
            columns={[...selected.columns, 'Created (Sydney)', 'Reference']}
            rows={historyRows(detail)}
          />
        ) : (
          <EmptyState title={`No ${selected.label.toLowerCase()} to display`} />
        )}
        {(hasCursor || nextCursor) && (
          <nav className="flex gap-4" aria-label={`${selected.label} pages`}>
            {hasCursor && (
              <a
                href={sectionHref(profile.reference, section)}
                className={customerLinkClass}
              >
                First page
              </a>
            )}
            {nextCursor && (
              <a
                href={sectionHref(profile.reference, section, nextCursor)}
                className={customerLinkClass}
              >
                Next page
              </a>
            )}
          </nav>
        )}
      </section>
    </>
  );
}
