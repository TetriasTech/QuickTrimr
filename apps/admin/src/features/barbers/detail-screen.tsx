import {
  ADMIN_BARBER_HISTORY_SECTIONS,
  BOOKING_TYPE_VALUE,
} from '@quicktrimr/shared';

import { PageHeader } from '@/components/admin/layout';
import {
  Money,
  RecordDate,
  recordLinkClass,
  StatusBadge,
} from '@/components/admin/presentation';
import { EmptyState } from '@/components/admin/states';
import { ReadOnlyTable } from '@/components/admin/table-surface';

import { BarberDetailSummary, BarberFacts } from './detail-summary';

import type { AdminReadBarberDetailResponse as Detail } from '@quicktrimr/validation';
import type { ReactNode } from 'react';

const sections = {
  services: { label: 'Services', columns: ['Service', 'Price', 'Status'] },
  reliability: {
    label: 'Reliability events',
    columns: ['Event', 'Level before', 'Level after', 'Evidence'],
  },
  sessions: {
    label: 'Available Now sessions',
    columns: ['Status', 'End time (Sydney)'],
  },
  bookings: { label: 'Bookings', columns: ['Type', 'Status'] },
  earnings: { label: 'Earnings', columns: ['Status', 'Net'] },
  payouts: { label: 'Payouts', columns: ['Status', 'Net'] },
};

type ReliabilityEvent = Extract<
  Detail,
  { section: 'reliability' }
>['rows'][number];

function EventEvidence({ event }: { event: ReliabilityEvent }) {
  const { policy } = event;
  return (
    <details className="min-w-36">
      <summary className={`cursor-pointer ${recordLinkClass}`}>
        Recorded evidence
      </summary>
      <div className="min-w-64 space-y-3 pt-2">
        <BarberFacts
          rows={[
            ['Booking', event.bookingReference ?? '—'],
            ['Corrected event', event.correctionReference ?? '—'],
            ['Admin reference', event.actorReference ?? '—'],
            ['Reason', event.reason ?? '—'],
            [
              'Override',
              event.overrideLevel ? (
                <StatusBadge
                  key="override"
                  kind="reliability"
                  status={event.overrideLevel}
                />
              ) : (
                '—'
              ),
            ],
            [
              'Recorded cooldown end',
              event.possibleCooldownUntil ? (
                <RecordDate
                  key="cooldown"
                  value={event.possibleCooldownUntil}
                />
              ) : (
                '—'
              ),
            ],
          ]}
        />
        {policy && (
          <BarberFacts
            rows={[
              ['Window (days)', policy.windowDays ?? '—'],
              ['Reset (days)', policy.resetDays ?? '—'],
              ['Cooldown (minutes)', policy.cooldownMinutes ?? '—'],
              ['Watch threshold', policy.thresholds.watch ?? '—'],
              ['Limited threshold', policy.thresholds.limited ?? '—'],
              ['Restricted threshold', policy.thresholds.restricted ?? '—'],
              [
                'Suspension review threshold',
                policy.thresholds.suspensionReview ?? '—',
              ],
              [
                'Search placement',
                policy.searchPenalty ? 'After non-restricted barbers' : '—',
              ],
            ]}
          />
        )}
      </div>
    </details>
  );
}

function historyRows(detail: Detail) {
  function row(item: Detail['rows'][number], ...cells: ReactNode[]) {
    return {
      key: item.reference,
      cells: [
        ...cells,
        <RecordDate key="date" value={item.createdAt} />,
        <span key="reference" className="font-mono text-xs">
          {item.reference}
        </span>,
      ],
    };
  }
  switch (detail.section) {
    case 'services':
      return detail.rows.map((item) =>
        row(
          item,
          item.name ?? 'Unnamed service',
          <Money key="price" amount={item.priceCents} />,
          item.archived ? 'Archived' : 'Active',
        ),
      );
    case 'reliability':
      return detail.rows.map((item) =>
        row(
          item,
          item.offence
            ? 'Cancellation offence'
            : item.correctionReference
              ? 'Correction'
              : item.actorReference
                ? 'Admin action'
                : 'Recorded event',
          item.previousLevel ? (
            <StatusBadge
              key="before"
              kind="reliability"
              status={item.previousLevel}
            />
          ) : (
            '—'
          ),
          item.resultingLevel ? (
            <StatusBadge
              key="after"
              kind="reliability"
              status={item.resultingLevel}
            />
          ) : (
            '—'
          ),
          <div key="evidence" className="space-y-2">
            <EventEvidence event={item} />
            {item.offence && (
              <a
                className={recordLinkClass}
                href={`/barbers/${detail.profile.reference}?section=reliability&correction=${item.reference}#reliability-actions`}
              >
                Select offence for correction
              </a>
            )}
          </div>,
        ),
      );
    case 'sessions':
      return detail.rows.map((item) =>
        row(
          item,
          <StatusBadge key="status" kind="availability" status={item.status} />,
          item.availableUntil ? (
            <RecordDate key="end" value={item.availableUntil} />
          ) : (
            '—'
          ),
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
    case 'earnings':
    case 'payouts': {
      const kind = detail.section === 'earnings' ? 'earning' : 'payout';
      return detail.rows.map((item) =>
        row(
          item,
          <StatusBadge key="status" kind={kind} status={item.status} />,
          <Money key="net" amount={item.netCents} />,
        ),
      );
    }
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
  return `/barbers/${reference}?${params}#barber-history`;
}

export function BarberDirectoryLink() {
  return (
    // eslint-disable-next-line @next/next/no-html-link-for-pages -- Full navigation runs the audited read.
    <a href="/barbers" className={recordLinkClass}>
      All barbers
    </a>
  );
}

export function BarberDetail({
  detail,
  hasCursor,
  reliabilityActions,
}: {
  detail: Detail;
  hasCursor: boolean;
  reliabilityActions?: ReactNode;
}) {
  const { profile, section, nextCursor } = detail;
  const selected = sections[section];
  return (
    <>
      <BarberDirectoryLink />
      <PageHeader
        title={profile.displayName ?? 'Unnamed barber'}
        actions={
          <a
            href={`/barbers/${profile.reference}?section=reliability#reliability-actions`}
            className={recordLinkClass}
          >
            Manage reliability
          </a>
        }
      />
      <BarberDetailSummary detail={detail} />
      {reliabilityActions}
      <section
        className="space-y-4"
        id="barber-history"
        aria-labelledby="barber-history-title"
      >
        <h2 id="barber-history-title" className="text-lg font-semibold">
          Barber history
        </h2>
        <nav
          className="flex flex-wrap gap-2"
          aria-label="Barber history sections"
        >
          {ADMIN_BARBER_HISTORY_SECTIONS.map((item) => (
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
                className={recordLinkClass}
              >
                First page
              </a>
            )}
            {nextCursor && (
              <a
                href={sectionHref(profile.reference, section, nextCursor)}
                className={recordLinkClass}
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
