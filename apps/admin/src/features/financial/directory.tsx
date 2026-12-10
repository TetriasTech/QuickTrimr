import { EARNING_STATUS, PAYMENT_STATUS } from '@quicktrimr/shared';
import { getStatusPresentation } from '@quicktrimr/ui/presentation';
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
import { Button } from '@/components/ui/button';
import { BookingFacts } from '@/features/bookings/booking-presentation';

import { FinancialAmount } from './presentation';

import type { FinancialListResult } from './read-financial';
import type {
  AdminFinancialKind,
  AdminFinancialList,
} from '@quicktrimr/validation';

export const financialPaths = {
  payments: '/payments',
  earnings: '/payments/earnings',
} as const;
type SearchParams = Record<string, string | string[] | undefined>;

export function FinancialNav({ kind }: { kind: AdminFinancialKind }) {
  return (
    <nav aria-label="Financial records" className="flex flex-wrap gap-2">
      {(['payments', 'earnings'] as const).map((item) => (
        <Link
          key={item}
          href={financialPaths[item]}
          prefetch={false}
          aria-current={item === kind ? 'page' : undefined}
          className="rounded-md border bg-card px-4 py-2 text-sm font-semibold capitalize hover:bg-muted aria-[current=page]:border-primary aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground"
        >
          {item}
        </Link>
      ))}
    </nav>
  );
}

const inputClass =
  'min-h-10 w-full rounded-md border bg-background px-3 py-2 text-sm';
function Filters({
  kind,
  raw,
  range,
}: {
  kind: AdminFinancialKind;
  raw: SearchParams;
  range?: { from: string; to: string } | undefined;
}) {
  const payments = kind === 'payments';
  const statuses = payments ? PAYMENT_STATUS : EARNING_STATUS;
  const input = (
    key: string,
    label: string,
    type: 'text' | 'date' | 'number',
    fallback = '',
  ) => (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      <input
        className={inputClass}
        name={key}
        type={type}
        defaultValue={typeof raw[key] === 'string' ? raw[key] : fallback}
        {...(type === 'number' ? { step: '0.01', min: '0' } : {})}
      />
    </label>
  );
  return (
    <form
      action={financialPaths[kind]}
      method="get"
      aria-label="Filter financial records"
      className="rounded-xl border bg-card p-4"
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="flex flex-col gap-1 text-sm font-medium">
          <label htmlFor="financial-status">Status</label>
          <select
            id="financial-status"
            name="status"
            className={inputClass}
            defaultValue={typeof raw.status === 'string' ? raw.status : ''}
          >
            <option value="">Any status</option>
            {statuses.map((status) => (
              <option key={status} value={status}>
                {
                  getStatusPresentation(
                    payments ? 'payment' : 'earning',
                    status,
                  ).label
                }
              </option>
            ))}
          </select>
        </div>
        {input('from', 'Created from (Sydney)', 'date', range?.from)}
        {input('to', 'Created through (Sydney)', 'date', range?.to)}
        {input('barberId', 'Barber reference', 'text')}
        {payments && input('clientId', 'Customer reference', 'text')}
        {payments && input('minGross', 'Minimum gross (AUD)', 'number')}
        {payments && input('maxGross', 'Maximum gross (AUD)', 'number')}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="submit">Apply filters</Button>
        <Link
          className={recordLinkClass}
          href={financialPaths[kind]}
          prefetch={false}
        >
          Reset filters
        </Link>
      </div>
    </form>
  );
}

function Totals({ list }: { list: AdminFinancialList }) {
  const { totals } = list;
  return (
    <DetailPanel title="Totals for all matching records">
      <p className="mb-4 text-sm text-muted-foreground">
        {totals.count} matching {list.kind} · {list.from} to {list.to} (Sydney
        creation dates)
      </p>
      {list.kind === 'payments' ? (
        <BookingFacts
          rows={[
            [
              'Verified captures',
              <Money key="captures" amount={list.totals.capturedCents} />,
            ],
            [
              'Confirmed refunds',
              <Money key="refunds" amount={list.totals.refundedCents} />,
            ],
            [
              'Retained commission',
              <FinancialAmount
                key="commission"
                amount={list.totals.retainedCommissionCents}
                incomplete={list.totals.incompleteCommissionCount}
              />,
            ],
            [
              'Retained Stripe fees',
              <FinancialAmount
                key="fees"
                amount={list.totals.retainedFeeCents}
                incomplete={list.totals.incompleteFeeCount}
              />,
            ],
            [
              'QuickTrimr after processing',
              <FinancialAmount
                key="net"
                amount={list.totals.platformNetCents}
                incomplete={list.totals.incompleteNetCount}
              />,
            ],
          ]}
        />
      ) : (
        <BookingFacts
          rows={[
            ['Gross', <Money key="gross" amount={list.totals.grossCents} />],
            [
              'Adjusted commission',
              <Money key="commission" amount={list.totals.commissionCents} />,
            ],
            [
              'Barber entitlement',
              <Money key="barber" amount={list.totals.barberNetCents} />,
            ],
          ]}
        />
      )}
    </DetailPanel>
  );
}

function PaymentTable({
  list,
}: {
  list: Extract<AdminFinancialList, { kind: 'payments' }>;
}) {
  return (
    <ReadOnlyTable
      caption="Payments"
      columns={[
        'Payment',
        'Status',
        'Stripe PaymentIntent',
        'Gross',
        'Captured',
        'Refunded',
        'QuickTrimr after processing',
      ]}
      rows={list.rows.map((row) => ({
        key: row.reference,
        cells: [
          <div key="payment" className="min-w-40 space-y-1">
            <Link
              className={recordLinkClass}
              prefetch={false}
              href={`/payments/${row.reference}`}
            >
              Payment detail
            </Link>
            <div className="text-xs text-muted-foreground">
              <RecordDate value={row.createdAt} />
            </div>
          </div>,
          <div key="status" className="min-w-28 space-y-1">
            <StatusBadge kind="payment" status={row.status} />
            {(row.requiresReview ||
              (row.capturedCents > 0 && row.platformNetCents === null)) && (
              <div className="text-xs font-medium text-muted-foreground">
                Reconciliation needed
              </div>
            )}
          </div>,
          <code key="stripe" className="wrap-anywhere text-xs">
            {row.stripePaymentIntentId ?? 'Awaiting reference'}
          </code>,
          <Money key="gross" amount={row.grossCents} />,
          <Money key="captured" amount={row.capturedCents} />,
          <Money key="refunded" amount={row.confirmedRefundedCents} />,
          row.capturedCents === 0 && !row.requiresReview ? (
            '—'
          ) : (
            <FinancialAmount key="net" amount={row.platformNetCents} />
          ),
        ],
      }))}
    />
  );
}

function EarningTable({
  list,
}: {
  list: Extract<AdminFinancialList, { kind: 'earnings' }>;
}) {
  return (
    <ReadOnlyTable
      caption="Earnings"
      columns={[
        'Earning',
        'Status',
        'Barber reference',
        'Gross',
        'Adjusted commission',
        'Barber entitlement',
      ]}
      rows={list.rows.map((row) => ({
        key: row.reference,
        cells: [
          <div key="earning" className="min-w-40 space-y-1">
            <Link
              className={recordLinkClass}
              prefetch={false}
              href={`/payments/earnings/${row.reference}`}
            >
              Earning detail
            </Link>
            <div className="text-xs text-muted-foreground">
              <RecordDate value={row.createdAt} />
            </div>
          </div>,
          <div key="status" className="space-y-1">
            <StatusBadge kind="earning" status={row.status} />
            {row.isCancellation && (
              <div className="text-xs text-muted-foreground">Cancellation</div>
            )}
          </div>,
          <code key="barber" className="wrap-anywhere text-xs">
            {row.barberId}
          </code>,
          <Money key="gross" amount={row.grossCents} />,
          <Money key="commission" amount={row.commissionCents} />,
          <Money key="barber-net" amount={row.barberNetCents} />,
        ],
      }))}
    />
  );
}

export function FinancialDirectory({
  kind,
  result,
  raw,
}: {
  kind: AdminFinancialKind;
  result: FinancialListResult;
  raw: SearchParams;
}) {
  const list = result.status === 'ready' ? result.list : null;
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(raw)) {
    if (name !== 'cursor' && typeof value === 'string' && value)
      query.set(name, value);
  }
  if (list) {
    query.set('from', list.from);
    query.set('to', list.to);
  }
  const first = query.toString();
  if (list?.nextCursor) query.set('cursor', list.nextCursor);
  return (
    <>
      <PageHeader title={kind === 'payments' ? 'Payments' : 'Earnings'} />
      <FinancialNav kind={kind} />
      <Filters kind={kind} raw={raw} range={list ?? undefined} />
      {list ? (
        <>
          <Totals list={list} />
          {list.rows.length ? (
            list.kind === 'payments' ? (
              <PaymentTable list={list} />
            ) : (
              <EarningTable list={list} />
            )
          ) : (
            <EmptyState
              title={`No ${kind} match these filters`}
              description="Change the date range or clear a filter."
            />
          )}
          {(raw.cursor || list.nextCursor) && (
            <nav
              aria-label="Financial record pages"
              className="flex flex-wrap gap-4"
            >
              {raw.cursor && (
                <Link
                  className={recordLinkClass}
                  prefetch={false}
                  href={`${financialPaths[kind]}?${first}`}
                >
                  First page
                </Link>
              )}
              {list.nextCursor && (
                <Link
                  className={recordLinkClass}
                  prefetch={false}
                  href={`${financialPaths[kind]}?${query}`}
                >
                  Next page
                </Link>
              )}
            </nav>
          )}
        </>
      ) : (
        <ErrorState
          title={
            result.status === 'invalid'
              ? 'Filters could not be applied'
              : `Could not load ${kind}`
          }
          description={
            result.status === 'invalid'
              ? 'Choose both dates within the allowed range, use full references and check the gross amount limits.'
              : 'Try again in a moment.'
          }
          action={
            <Link
              href={financialPaths[kind]}
              prefetch={false}
              className={recordLinkClass}
            >
              Reset and reload
            </Link>
          }
        />
      )}
    </>
  );
}
