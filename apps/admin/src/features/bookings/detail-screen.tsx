import {
  ADMIN_BOOKING_SECTIONS,
  EARNING_STATUS_VALUE,
  PAYMENT_STATUS_VALUE,
  USER_ROLE_VALUE,
} from '@quicktrimr/shared';

import { DetailPanel, PageHeader } from '@/components/admin/layout';
import {
  Money,
  RecordDate,
  recordLinkClass,
  StatusBadge,
} from '@/components/admin/presentation';
import { EmptyState } from '@/components/admin/states';
import { ReadOnlyTable } from '@/components/admin/table-surface';
import { FinancialReference } from '@/features/financial/presentation';

import {
  BookingDirectoryLink,
  BookingFacts,
  bookingTypeLabel,
} from './booking-presentation';
import { CancellationBreakdown } from './cancellation-impact';
import { CompleteBookingAction } from './complete-booking-action';

import type {
  AdminCancellationImpact,
  AdminGetBookingDetailResponse as Detail,
} from '@quicktrimr/validation';
import type { ReactNode } from 'react';

const sections = {
  history: {
    label: 'Status history',
    columns: [
      'Recorded (Sydney)',
      'From',
      'To',
      'Actor',
      'Reason',
      'Reference',
    ],
  },
  payments: {
    label: 'Payments',
    columns: ['Payment', 'Amounts', 'Stripe references', 'Recovery'],
  },
  disputes: {
    label: 'Disputes',
    columns: ['Reference', 'Status', 'Category', 'Created (Sydney)'],
  },
  refunds: {
    label: 'Refunds',
    columns: [
      'Stripe refund',
      'Payment reference',
      'Amount',
      'Status',
      'Source',
    ],
  },
} as const;

const actors = {
  [USER_ROLE_VALUE.CLIENT]: 'Customer',
  [USER_ROLE_VALUE.BARBER]: 'Barber',
  [USER_ROLE_VALUE.ADMIN]: 'Admin',
};

function label(value: string) {
  const words = value.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function reference(value: string | null) {
  return value ? (
    <span className="break-all font-mono text-xs">{value}</span>
  ) : (
    '—'
  );
}

type PaymentRow = Extract<Detail, { section: 'payments' }>['rows'][number];
function paymentCells(item: PaymentRow): ReactNode[] {
  return [
    <div key="record" className="min-w-40 space-y-2">
      <StatusBadge kind="payment" status={item.status} />
      <div>
        <FinancialReference
          reference={item.reference}
          href={`/payments/${item.reference}`}
        />
      </div>
      <RecordDate value={item.createdAt} />
    </div>,
    <dl
      key="amounts"
      className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 whitespace-nowrap"
    >
      <dt>Gross</dt>
      <dd>
        <Money amount={item.grossCents} />
      </dd>
      <dt>Captured</dt>
      <dd>
        {item.capturedCents === null ? (
          'Unavailable'
        ) : (
          <Money amount={item.capturedCents} />
        )}
      </dd>
      <dt>Refunded</dt>
      <dd>
        <Money amount={item.refundedCents} />
      </dd>
    </dl>,
    <dl key="references" className="min-w-40 space-y-1">
      <dt>Current PaymentIntent</dt>
      <dd>{reference(item.stripePaymentIntentId)}</dd>
      {item.retiredStripePaymentIntentId && (
        <>
          <dt>Retired PaymentIntent</dt>
          <dd>{reference(item.retiredStripePaymentIntentId)}</dd>
          {item.retiredAt && (
            <dd>
              <RecordDate value={item.retiredAt} />
            </dd>
          )}
        </>
      )}
    </dl>,
    <div key="recovery" className="min-w-32 space-y-1">
      {item.captureFailureReason && (
        <p>
          {item.captureFailureReason === PAYMENT_STATUS_VALUE.CAPTURE_FAILED
            ? 'Capture failed'
            : 'Authorisation expired'}
        </p>
      )}
      {item.recoveryDeadline && (
        <p>
          Recovery deadline <RecordDate value={item.recoveryDeadline} />
        </p>
      )}
      {!item.captureFailureReason && !item.recoveryDeadline && '—'}
    </div>,
  ];
}

function historyRows(detail: Detail) {
  switch (detail.section) {
    case 'history':
      return detail.rows.map((item) => ({
        key: item.reference,
        cells: [
          <RecordDate key="recorded" value={item.createdAt} />,
          item.fromStatus ? (
            <StatusBadge key="before" kind="booking" status={item.fromStatus} />
          ) : (
            '—'
          ),
          <StatusBadge key="after" kind="booking" status={item.toStatus} />,
          <div key="actor" className="min-w-32 space-y-1">
            <p className="font-semibold">
              {item.actorRole ? actors[item.actorRole] : 'System'}
            </p>
            {item.actorId && <div>{reference(item.actorId)}</div>}
          </div>,
          item.reason,
          reference(item.reference),
        ],
      }));
    case 'payments':
      return detail.rows.map((item) => ({
        key: item.reference,
        cells: paymentCells(item),
      }));
    case 'disputes':
      return detail.rows.map((item) => ({
        key: item.reference,
        cells: [
          reference(item.reference),
          <StatusBadge key="status" kind="dispute" status={item.status} />,
          item.reasonCategory ? label(item.reasonCategory) : 'Unavailable',
          <RecordDate key="created" value={item.createdAt} />,
        ],
      }));
    case 'refunds':
      return detail.rows.map((item) => ({
        key: item.reference,
        cells: [
          <FinancialReference
            key="refund"
            reference={item.refundId}
            href={`/payments/${item.paymentId}?refund=${item.reference}`}
          />,
          <FinancialReference
            key="payment"
            reference={item.paymentId}
            href={`/payments/${item.paymentId}`}
          />,
          <Money key="amount" amount={item.refundCents} />,
          label(item.status),
          item.isCancellation ? 'Cancellation' : 'Other refund',
        ],
      }));
  }
}

function sectionHref(
  bookingId: string,
  section: Detail['section'],
  cursor?: string,
) {
  const query = new URLSearchParams({ section });
  if (cursor) query.set('cursor', cursor);
  return `/bookings/${bookingId}?${query}#booking-records`;
}

export function BookingPaymentSummary({
  payment,
}: {
  payment: PaymentRow | null;
}) {
  return (
    <DetailPanel title="Latest payment record">
      {payment ? (
        <div className="grid gap-4 text-sm sm:grid-cols-2 xl:grid-cols-4">
          {paymentCells(payment)}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No payment recorded.</p>
      )}
    </DetailPanel>
  );
}

function participantLink(href: string, id: string, name?: string | null) {
  return (
    <>
      <a className={recordLinkClass} href={href}>
        {name ?? id}
      </a>
      {name && <div>{reference(id)}</div>}
    </>
  );
}

export function BookingDetail({
  detail,
  hasCursor,
  cancellationImpact,
}: {
  detail: Detail;
  hasCursor: boolean;
  cancellationImpact?: AdminCancellationImpact | null | undefined;
}) {
  const { booking, earning } = detail;
  return (
    <>
      <BookingDirectoryLink />
      <PageHeader
        title="Booking record"
        description={booking.bookingId}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge kind="booking" status={booking.status} />
            {detail.completionOverrideDue &&
              earning?.status === EARNING_STATUS_VALUE.PENDING && (
                <CompleteBookingAction
                  bookingId={booking.bookingId}
                  barberNetCents={earning.barberNetCents}
                />
              )}
          </div>
        }
      />
      <BookingRecordPanels
        detail={detail}
        cancellationImpact={cancellationImpact}
      />
      <BookingRecordSections
        detail={detail}
        hasCursor={hasCursor}
        href={(section, cursor) =>
          sectionHref(booking.bookingId, section, cursor)
        }
      />
    </>
  );
}

export function BookingRecordPanels({
  detail,
  customerName,
  barberName,
  cancellationImpact,
}: {
  detail: Detail;
  customerName?: string | null;
  barberName?: string | null;
  cancellationImpact?: AdminCancellationImpact | null | undefined;
}) {
  const { booking, request, earning, cancellation } = detail;
  return (
    <>
      <DetailPanel title="Booking">
        <BookingFacts
          rows={[
            ['Booking type', bookingTypeLabel[booking.bookingType]],
            [
              'Created (Sydney)',
              <RecordDate key="created" value={booking.createdAt} />,
            ],
            [
              'Scheduled (Sydney)',
              booking.scheduledFor ? (
                <RecordDate key="scheduled" value={booking.scheduledFor} />
              ) : (
                '—'
              ),
            ],
            ['Gross', <Money key="gross" amount={booking.grossCents} />],
            [
              'Customer',
              participantLink(
                `/clients/${booking.clientId}`,
                booking.clientId,
                customerName,
              ),
            ],
            [
              'Barber',
              participantLink(
                `/barbers/${booking.barberId}`,
                booking.barberId,
                barberName,
              ),
            ],
          ]}
        />
      </DetailPanel>
      <DetailPanel title="Request snapshot">
        <BookingFacts
          rows={[
            ['Request reference', reference(request.requestId)],
            ['Request status', label(request.status)],
            [
              'Created (Sydney)',
              <RecordDate key="requested" value={request.createdAt} />,
            ],
            [
              'Request deadline (Sydney)',
              request.expiresAt ? (
                <RecordDate key="expires" value={request.expiresAt} />
              ) : (
                '—'
              ),
            ],
            ['Service', request.serviceName ?? 'Unavailable'],
            [
              'Service price',
              <Money key="price" amount={request.servicePriceCents} />,
            ],
            [
              'Platform commission',
              <>
                <Money amount={request.commissionCents} /> (
                {request.commissionPctSnapshot}%)
              </>,
            ],
            [
              'Barber net at acceptance',
              <Money key="net" amount={request.barberNetCents} />,
            ],
            [
              'Cancellation refund share',
              request.cancellationRefundPct === null
                ? 'Unavailable'
                : `${request.cancellationRefundPct}%`,
            ],
            [
              'Cancellation inconvenience share',
              request.cancellationInconveniencePct === null
                ? 'Unavailable'
                : `${request.cancellationInconveniencePct}%`,
            ],
            [
              'Late cancellation window',
              request.lateCancelWindowHours === null
                ? 'Unavailable'
                : `${request.lateCancelWindowHours} hours`,
            ],
          ]}
        />
      </DetailPanel>
      <div className="grid gap-4 xl:grid-cols-2">
        <DetailPanel title="Earning">
          {earning ? (
            <BookingFacts
              rows={[
                [
                  'Reference',
                  <FinancialReference
                    key="earning-ref"
                    reference={earning.earningId}
                    href={`/payments/earnings/${earning.earningId}`}
                  />,
                ],
                [
                  'Status',
                  <StatusBadge
                    key="earning-status"
                    kind="earning"
                    status={earning.status}
                  />,
                ],
                [
                  'Barber net',
                  <Money key="earning-net" amount={earning.barberNetCents} />,
                ],
              ]}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              No earning recorded.
            </p>
          )}
        </DetailPanel>
        <DetailPanel title="Cancellation">
          {cancellation ? (
            <BookingFacts
              rows={[
                ['Applied rule', cancellation.ruleApplied],
                ['Refund progress', label(cancellation.status)],
                [
                  'Confirmed (Sydney)',
                  <RecordDate
                    key="cancelled"
                    value={cancellation.confirmedAt}
                  />,
                ],
                ['Actor reference', reference(cancellation.actorId)],
                [
                  'Refund obligation',
                  <Money key="refund" amount={cancellation.refundCents} />,
                ],
                [
                  'Barber inconvenience amount',
                  <Money
                    key="inconvenience"
                    amount={cancellation.barberInconvenienceCents}
                  />,
                ],
              ]}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              No cancellation terms recorded.
            </p>
          )}
          {cancellationImpact && (
            <CancellationBreakdown impact={cancellationImpact} />
          )}
          {cancellationImpact === null && (
            <p role="alert" className="mt-4 text-sm text-muted-foreground">
              The cancellation financial breakdown is unavailable. Refresh the
              booking to try again.
            </p>
          )}
        </DetailPanel>
      </div>
    </>
  );
}

export function BookingRecordSections({
  detail,
  hasCursor,
  href,
}: {
  detail: Detail;
  hasCursor: boolean;
  href: (section: Detail['section'], cursor?: string) => string;
}) {
  const { section, nextCursor } = detail;
  const selected = sections[section];
  return (
    <section
      id="booking-records"
      className="space-y-4"
      aria-labelledby="booking-records-title"
    >
      <h2 id="booking-records-title" className="text-lg font-semibold">
        Booking records
      </h2>
      <nav
        className="flex flex-wrap gap-2"
        aria-label="Booking record sections"
      >
        {ADMIN_BOOKING_SECTIONS.map((item) => (
          <a
            key={item}
            href={href(item)}
            aria-current={item === section ? 'page' : undefined}
            className="rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:border-primary aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground"
          >
            {sections[item].label}
          </a>
        ))}
      </nav>
      {detail.rows.length ? (
        <ReadOnlyTable
          caption={selected.label}
          columns={selected.columns}
          rows={historyRows(detail)}
        />
      ) : (
        <EmptyState title={`No ${selected.label.toLowerCase()} to display`} />
      )}
      {(hasCursor || nextCursor) && (
        <nav className="flex gap-4" aria-label={`${selected.label} pages`}>
          {hasCursor && (
            <a className={recordLinkClass} href={href(section)}>
              First page
            </a>
          )}
          {nextCursor && (
            <a className={recordLinkClass} href={href(section, nextCursor)}>
              Next page
            </a>
          )}
        </nav>
      )}
    </section>
  );
}
