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
import {
  FinancialAmount,
  FinancialReference,
} from '@/features/financial/presentation';

import {
  attentionAge,
  bankLabel,
  NextPayoutPage,
  PayoutNav,
  RecordedDate,
  retryLabel,
  words,
} from './payout-presentation';

import type { PayoutDetailResult } from './read-payouts';
import type {
  AdminPayoutDetail,
  AdminPayoutHold,
  AdminPayoutItem,
} from '@quicktrimr/validation';

function BatchFacts({
  batch,
}: {
  batch: Extract<AdminPayoutDetail, { kind: 'batch' }>['record'];
}) {
  return (
    <DetailPanel title="Batch reconciliation">
      <BookingFacts
        rows={[
          [
            'Scheduled cut-off (Sydney)',
            <RecordedDate key="cutoff" value={batch.scheduledCutoff} />,
          ],
          [
            'Recorded batch total',
            <FinancialAmount
              key="recorded"
              amount={batch.recordedTotalCents}
            />,
          ],
          [
            'Sum of item entitlements',
            <Money key="sum" amount={batch.itemTotalCents} />,
          ],
          [
            'Bank payments confirmed',
            `${batch.paidItemCount} of ${batch.itemCount} items`,
          ],
          [
            'Recorded Stripe fees (platform cost)',
            <FinancialAmount key="fees" amount={batch.recordedFeeCents} />,
          ],
        ]}
      />
      {batch.recordedTotalCents === null ? (
        <p className="mt-4 text-sm text-muted-foreground">
          The original queue receipt is unavailable.
        </p>
      ) : (
        batch.recordedTotalCents !== batch.itemTotalCents && (
          <p role="alert" className="mt-4 font-semibold">
            Batch total differs from the item total.
          </p>
        )
      )}
    </DetailPanel>
  );
}

function ItemFacts({ item, now }: { item: AdminPayoutItem; now: string }) {
  return (
    <>
      <DetailPanel title="Payout stages">
        <BookingFacts
          rows={[
            [
              'Batch reference',
              <FinancialReference
                key="batch"
                href={`/payouts/batches/${item.batchId}`}
                reference={item.batchId}
              />,
            ],
            [
              'Barber reference',
              <FinancialReference
                key="barber"
                href={`/barbers/${item.barberId}`}
                reference={item.barberId}
              />,
            ],
            [
              'Barber entitlement',
              <Money key="amount" amount={item.amountCents} />,
            ],
            [
              'Stripe transfer',
              item.transferId ?? 'No funding transfer recorded',
            ],
            [
              'Stripe bank payout',
              item.bankPayoutId ?? 'No bank payout recorded',
            ],
            ['Bank payout status', bankLabel(item.bankState)],
            [
              'Estimated bank arrival',
              <RecordedDate key="arrival" value={item.estimatedArrival} />,
            ],
            [
              'Recorded Stripe fees (platform cost)',
              <FinancialAmount key="fees" amount={item.recordedFeeCents} />,
            ],
          ]}
        />
      </DetailPanel>
      <DetailPanel title="Processing and next action">
        <BookingFacts
          rows={[
            ['Retry eligibility', retryLabel[item.retryState]],
            ['Reason', item.reason ? words(item.reason) : 'None recorded'],
            [
              'Attention age',
              item.reason ? attentionAge(item.attentionSince, now) : '—',
            ],
            [
              'Provider holding deadline',
              <RecordedDate key="deadline" value={item.holdingDeadline} />,
            ],
            [
              'Worker recheck',
              <RecordedDate key="check" value={item.checkAfter} />,
            ],
            [
              'Latest admin notice',
              <RecordedDate
                key="notice"
                value={item.latestAlertAt}
                fallback="None recorded"
              />,
            ],
          ]}
        />
        {item.nextAction && <p className="mt-4 text-sm">{item.nextAction}</p>}
      </DetailPanel>
    </>
  );
}

function HoldFacts({ hold, now }: { hold: AdminPayoutHold; now: string }) {
  return (
    <DetailPanel title="Unqueued balance">
      <BookingFacts
        rows={[
          [
            'Barber reference',
            <FinancialReference
              key="barber"
              href={`/barbers/${hold.barberId}`}
              reference={hold.barberId}
            />,
          ],
          [
            'Recorded held entitlement',
            <Money key="amount" amount={hold.amountCents} />,
          ],
          [
            'Queue cut-off (Sydney)',
            <RecordDate key="cutoff" value={hold.scheduledCutoff} />,
          ],
          ['Attention age', attentionAge(hold.attentionSince, now)],
          ['Reason', hold.reason],
          ['Next action', hold.nextAction],
          [
            'Latest admin notice',
            <RecordedDate
              key="notice"
              value={hold.latestAlertAt}
              fallback="None recorded"
            />,
          ],
        ]}
      />
    </DetailPanel>
  );
}

const sectionTitles = {
  items: 'Batch items',
  earnings: 'Linked earnings',
  attempts: 'Provider attempts',
  history: 'Payout history',
  alerts: 'Admin notices',
} as const;
function DetailRows({ detail }: { detail: AdminPayoutDetail }) {
  if (!detail.rows.length)
    return (
      <EmptyState
        title={`No ${sectionTitles[detail.section].toLowerCase()} to display`}
      />
    );
  switch (detail.section) {
    case 'items':
      return (
        <ReadOnlyTable
          caption="Batch items"
          columns={[
            'Barber',
            'Entitlement',
            'Item status',
            'Stripe transfer',
            'Bank payout',
            'Estimated arrival',
          ]}
          rows={detail.rows.map((row) => ({
            key: row.reference,
            cells: [
              <Link
                key="item"
                href={`/payouts/items/${row.reference}`}
                className={recordLinkClass}
                prefetch={false}
              >
                {row.barberId}
              </Link>,
              <Money key="amount" amount={row.amountCents} />,
              <StatusBadge key="status" kind="payout" status={row.status} />,
              row.transferId ?? '—',
              <div key="bank" className="min-w-32 space-y-1">
                <p>{bankLabel(row.bankState)}</p>
                {row.bankPayoutId && (
                  <code className="wrap-anywhere text-xs">
                    {row.bankPayoutId}
                  </code>
                )}
              </div>,
              <RecordedDate key="arrival" value={row.estimatedArrival} />,
            ],
          }))}
        />
      );
    case 'earnings':
      return (
        <ReadOnlyTable
          caption="Linked earnings"
          columns={['Earning', 'Booking', 'Status', 'Barber entitlement']}
          rows={detail.rows.map((row) => ({
            key: row.reference,
            cells: [
              <FinancialReference
                key="earning"
                href={`/payments/earnings/${row.reference}`}
                reference={row.reference}
              />,
              <FinancialReference
                key="booking"
                href={`/bookings/${row.bookingId}`}
                reference={row.bookingId}
              />,
              <StatusBadge key="status" kind="earning" status={row.status} />,
              <Money key="amount" amount={row.amountCents} />,
            ],
          }))}
        />
      );
    case 'attempts':
      return (
        <ReadOnlyTable
          caption="Provider attempts"
          columns={[
            'Recorded (Sydney)',
            'Operation',
            'Stripe reference',
            'Outcome',
            'Returned funds verified',
          ]}
          rows={detail.rows.map((row) => ({
            key: row.reference,
            cells: [
              <RecordDate key="date" value={row.createdAt} />,
              <span key="operation" className="capitalize">
                {words(row.operation)}
              </span>,
              row.transferId ?? row.payoutId ?? '—',
              row.confirmedNoEffect
                ? 'Confirmed no effect'
                : row.transferId
                  ? 'Funding transfer recorded'
                  : row.payoutId
                    ? `${bankLabel(row.bankStatus ?? 'awaiting_confirmation')}${row.isCurrent ? '' : ' · Previous attempt'}`
                    : 'Awaiting reconciliation',
              <RecordedDate key="returned" value={row.returnedAt} />,
            ],
          }))}
        />
      );
    case 'history':
      return (
        <ReadOnlyTable
          caption="Payout history"
          columns={[
            'Recorded (Sydney)',
            'Event',
            'Previous state',
            'Recorded state',
            'Reason',
          ]}
          rows={detail.rows.map((row) => ({
            key: row.reference,
            cells: [
              <RecordDate key="date" value={row.createdAt} />,
              <span key="action" className="capitalize">
                {words(row.action)}
              </span>,
              row.priorState ? words(row.priorState) : '—',
              row.nextState ? words(row.nextState) : '—',
              row.reason ? words(row.reason) : '—',
            ],
          }))}
        />
      );
    case 'alerts':
      return (
        <ReadOnlyTable
          caption="Admin notices"
          columns={['Recorded (Sydney)', 'Notice']}
          rows={detail.rows.map((row) => ({
            key: row.reference,
            cells: [
              <RecordDate key="date" value={row.createdAt} />,
              <span key="notice" className="capitalize">
                {words(row.kind)}
              </span>,
            ],
          }))}
        />
      );
  }
}

export function PayoutRecord({
  result,
  path,
  query,
}: {
  result: PayoutDetailResult;
  path: string;
  query: URLSearchParams;
}) {
  if (result.status !== 'ready')
    return (
      <ErrorState
        title="Could not load this payout record"
        action={
          <Link href="/payouts" className={recordLinkClass} prefetch={false}>
            Return to payout batches
          </Link>
        }
      />
    );
  const detail = result.data;
  const views =
    detail.kind === 'batch'
      ? (['items'] as const)
      : detail.kind === 'item'
        ? (['earnings', 'attempts', 'history', 'alerts'] as const)
        : (['earnings', 'alerts'] as const);
  return (
    <>
      <PayoutNav attention={detail.kind === 'hold'} />
      <PageHeader
        title={
          detail.kind === 'batch'
            ? 'Payout batch'
            : detail.kind === 'item'
              ? 'Payout item'
              : 'Account hold'
        }
        description={detail.record.reference}
        actions={
          detail.kind === 'hold' ? null : (
            <StatusBadge kind="payout" status={detail.record.status} />
          )
        }
      />
      {detail.kind === 'batch' ? (
        <BatchFacts batch={detail.record} />
      ) : detail.kind === 'item' ? (
        <ItemFacts item={detail.record} now={detail.serverNow} />
      ) : (
        <HoldFacts hold={detail.record} now={detail.serverNow} />
      )}
      <section className="space-y-4" aria-label={sectionTitles[detail.section]}>
        <h2 className="text-lg font-semibold">
          {sectionTitles[detail.section]}
        </h2>
        {views.length > 1 && (
          <nav
            aria-label="Payout record sections"
            className="flex flex-wrap gap-4"
          >
            {views.map((section) => (
              <Link
                key={section}
                href={`${path}?section=${section}`}
                className={recordLinkClass}
                prefetch={false}
                aria-current={detail.section === section ? 'page' : undefined}
              >
                {sectionTitles[section]}
              </Link>
            ))}
          </nav>
        )}
        {detail.kind === 'hold' && detail.section === 'earnings' && (
          <p className="text-sm text-muted-foreground">
            Currently qualifying unqueued earnings for the recorded cut-off.
          </p>
        )}
        <DetailRows detail={detail} />
        <NextPayoutPage
          path={path}
          query={query}
          section="cursor"
          cursor={detail.nextCursor}
          hrefLabel="Payout record pages"
        />
      </section>
    </>
  );
}
