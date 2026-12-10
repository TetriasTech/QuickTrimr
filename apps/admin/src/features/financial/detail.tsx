import Link from 'next/link';

import { DetailPanel, PageHeader } from '@/components/admin/layout';
import {
  Money,
  RecordDate,
  recordLinkClass,
  StatusBadge,
} from '@/components/admin/presentation';
import { EmptyState, ErrorState } from '@/components/admin/states';
import { ReadOnlyTable } from '@/components/admin/table-surface';
import { BookingFacts } from '@/features/bookings/booking-presentation';

import { FinancialNav, financialPaths } from './directory';
import { FinancialAmount, FinancialReference } from './presentation';

import type { FinancialDetailResult } from './read-financial';
import type {
  AdminFinancialDetail,
  AdminFinancialEarning,
  AdminFinancialKind,
  AdminFinancialPayment,
} from '@quicktrimr/validation';

const stateLabel = (value: string) => value.replaceAll('_', ' ');
function PaymentFacts({ payment }: { payment: AdminFinancialPayment }) {
  return (
    <>
      <DetailPanel title="Payment snapshot">
        <BookingFacts
          rows={[
            [
              'Created (Sydney)',
              <RecordDate key="date" value={payment.createdAt} />,
            ],
            [
              'Stripe PaymentIntent',
              payment.stripePaymentIntentId ?? 'Awaiting reference',
            ],
            [
              'Original gross',
              <Money key="gross" amount={payment.grossCents} />,
            ],
            [
              'Original commission',
              <FinancialAmount
                key="commission"
                amount={payment.originalCommissionCents}
              />,
            ],
            [
              'Original barber share',
              <FinancialAmount
                key="original"
                amount={payment.originalBarberCents}
              />,
            ],
            [
              'Booking reference',
              payment.bookingId ? (
                <FinancialReference
                  reference={payment.bookingId}
                  href={`/bookings/${payment.bookingId}?section=payments#booking-records`}
                />
              ) : (
                'Awaiting booking'
              ),
            ],
            [
              'Earning reference',
              payment.earningId ? (
                <FinancialReference
                  reference={payment.earningId}
                  href={`/payments/earnings/${payment.earningId}`}
                />
              ) : (
                'No earning recorded'
              ),
            ],
          ]}
        />
      </DetailPanel>
      <DetailPanel
        title={
          payment.isCancellation
            ? 'Cancellation reconciliation'
            : 'Service payment reconciliation'
        }
      >
        {(payment.requiresReview ||
          (payment.capturedCents > 0 && payment.platformNetCents === null)) && (
          <p className="mb-4 text-sm font-medium">
            This payment has incomplete evidence or requires provider review.
          </p>
        )}
        <BookingFacts
          rows={[
            [
              'Verified capture',
              <Money key="capture" amount={payment.capturedCents} />,
            ],
            [
              'Confirmed refunds',
              <Money key="refunds" amount={payment.confirmedRefundedCents} />,
            ],
            ...(payment.confirmedRefundedCents !== payment.recordedRefundedCents
              ? [
                  [
                    'Recorded refund amount under review',
                    <Money
                      key="recorded"
                      amount={payment.recordedRefundedCents}
                    />,
                  ] as const,
                ]
              : []),
            [
              'Retained commission',
              <FinancialAmount
                key="retained"
                amount={payment.retainedCommissionCents}
              />,
            ],
            [
              payment.isCancellation
                ? 'Barber inconvenience entitlement'
                : 'Barber entitlement',
              <FinancialAmount
                key="barber"
                amount={payment.barberEntitlementCents}
              />,
            ],
            [
              'Retained Stripe fee',
              <FinancialAmount key="fee" amount={payment.retainedFeeCents} />,
            ],
            [
              'QuickTrimr after processing',
              <FinancialAmount key="net" amount={payment.platformNetCents} />,
            ],
            ...(payment.cancellationRefundStatus
              ? [
                  [
                    'Cancellation refund status',
                    <span key="cancellation-status" className="capitalize">
                      {payment.cancellationRefundStatus}
                    </span>,
                  ] as const,
                ]
              : []),
          ]}
        />
      </DetailPanel>
    </>
  );
}

function EarningFacts({ earning }: { earning: AdminFinancialEarning }) {
  return (
    <DetailPanel
      title={
        earning.isCancellation ? 'Cancellation earning' : 'Service earning'
      }
    >
      <BookingFacts
        rows={[
          [
            'Created (Sydney)',
            <RecordDate key="date" value={earning.createdAt} />,
          ],
          [
            'Booking reference',
            <FinancialReference
              key="booking"
              reference={earning.bookingId}
              href={`/bookings/${earning.bookingId}`}
            />,
          ],
          [
            'Payment reference',
            earning.paymentId ? (
              <FinancialReference
                reference={earning.paymentId}
                href={`/payments/${earning.paymentId}`}
              />
            ) : (
              'No payment recorded'
            ),
          ],
          ['Original gross', <Money key="gross" amount={earning.grossCents} />],
          [
            'Original commission',
            <FinancialAmount
              key="original-commission"
              amount={earning.originalCommissionCents}
            />,
          ],
          [
            'Original barber share',
            <FinancialAmount
              key="original-barber"
              amount={earning.originalBarberCents}
            />,
          ],
          [
            'Adjusted commission',
            <Money key="commission" amount={earning.commissionCents} />,
          ],
          [
            earning.isCancellation
              ? 'Barber inconvenience entitlement'
              : 'Barber entitlement',
            <Money key="barber" amount={earning.barberNetCents} />,
          ],
        ]}
      />
    </DetailPanel>
  );
}

function RelatedRecords({
  detail,
  filtered,
}: {
  detail: AdminFinancialDetail;
  filtered: boolean;
}) {
  const id =
    detail.kind === 'payments'
      ? detail.record.reference
      : detail.record.paymentId;
  const base = id ? `/payments/${id}` : null;
  const reviews = detail.section === 'reviews';
  return (
    <section className="space-y-4" aria-label="Payment evidence">
      {base && (
        <nav
          className="flex flex-wrap gap-4"
          aria-label="Payment evidence sections"
        >
          <Link
            href={base}
            prefetch={false}
            className={recordLinkClass}
            aria-current={!reviews && !filtered ? 'page' : undefined}
          >
            All refunds
          </Link>
          <Link
            href={`${base}?section=reviews`}
            prefetch={false}
            className={recordLinkClass}
            aria-current={reviews ? 'page' : undefined}
          >
            Provider review records
          </Link>
        </nav>
      )}
      {detail.rows.length ? (
        detail.section === 'reviews' ? (
          <ReadOnlyTable
            caption="Provider review records"
            columns={[
              'Provider reference',
              'Reason',
              'Observed amount',
              'Provider status',
              'Recorded (Sydney)',
            ]}
            rows={detail.rows.map((row) => ({
              key: row.reference,
              cells: [
                <code key="reference" className="wrap-anywhere text-xs">
                  {row.stripeReference}
                </code>,
                <span key="source" className="capitalize">
                  {stateLabel(row.source)}
                </span>,
                <Money key="observed" amount={row.amountCents} />,
                <span key="status" className="capitalize">
                  {stateLabel(row.status)}
                </span>,
                <RecordDate key="date" value={row.createdAt} />,
              ],
            }))}
          />
        ) : (
          <ReadOnlyTable
            caption="Recorded refunds"
            columns={['Stripe refund', 'Amount', 'Status', 'Allocation']}
            rows={detail.rows.map((row) => ({
              key: row.reference,
              cells: [
                <FinancialReference
                  key="reference"
                  reference={row.stripeReference}
                  href={`${base}?refund=${row.reference}`}
                />,
                <Money key="amount" amount={row.amountCents} />,
                <span key="status" className="capitalize">
                  {stateLabel(row.status)}
                </span>,
                row.isCancellation ? 'Cancellation' : 'Service refund',
              ],
            }))}
          />
        )
      ) : (
        <EmptyState
          title={reviews ? 'No provider review records' : 'No matched refunds'}
        />
      )}
      {base && detail.nextCursor && (
        <Link
          prefetch={false}
          className={recordLinkClass}
          href={`${base}?section=${detail.section}&cursor=${detail.nextCursor}`}
        >
          Next {reviews ? 'review' : 'refund'} page
        </Link>
      )}
    </section>
  );
}

export function FinancialDetail({
  kind,
  result,
  selectedRefund,
}: {
  kind: AdminFinancialKind;
  result: FinancialDetailResult;
  selectedRefund: boolean;
}) {
  if (result.status !== 'ready')
    return (
      <ErrorState
        title={
          result.status === 'invalid'
            ? 'Invalid financial record request'
            : 'Could not load the financial record'
        }
        action={
          <Link
            href={financialPaths[kind]}
            prefetch={false}
            className={recordLinkClass}
          >
            Return to the directory
          </Link>
        }
      />
    );
  const { detail } = result;
  return (
    <>
      <FinancialNav kind={kind} />
      <PageHeader
        title={
          detail.kind === 'payments'
            ? selectedRefund
              ? 'Refund record'
              : 'Payment record'
            : 'Earning record'
        }
        description={detail.record.reference}
        actions={
          <StatusBadge
            kind={detail.kind === 'payments' ? 'payment' : 'earning'}
            status={detail.record.status}
          />
        }
      />
      {detail.kind === 'payments' ? (
        <PaymentFacts payment={detail.record} />
      ) : (
        <EarningFacts earning={detail.record} />
      )}
      {detail.kind === 'earnings' && detail.payment && (
        <PaymentFacts payment={detail.payment} />
      )}
      <RelatedRecords detail={detail} filtered={selectedRefund} />
    </>
  );
}
