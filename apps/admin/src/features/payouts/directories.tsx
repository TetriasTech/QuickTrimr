import { PAYOUT_STATUS } from '@quicktrimr/shared';
import { getStatusPresentation } from '@quicktrimr/ui/presentation';
import Link from 'next/link';

import { PageHeader } from '@/components/admin/layout';
import {
  Money,
  recordLinkClass,
  StatusBadge,
} from '@/components/admin/presentation';
import { EmptyState, ErrorState } from '@/components/admin/states';
import { ReadOnlyTable } from '@/components/admin/table-surface';
import { Button } from '@/components/ui/button';
import { FinancialAmount } from '@/features/financial/presentation';

import {
  attentionAge,
  NextPayoutPage,
  PayoutNav,
  RecordedDate,
  retryLabel,
  words,
} from './payout-presentation';

import type {
  PayoutAttentionResult,
  PayoutBatchResult,
  PayoutSearch,
} from './read-payouts';

const input =
  'min-h-10 w-full rounded-md border bg-background px-3 py-2 text-sm';
export function PayoutBatchDirectory({
  result,
  raw,
  query,
}: {
  result: PayoutBatchResult;
  raw: PayoutSearch;
  query: URLSearchParams;
}) {
  const data = result.status === 'ready' ? result.data : null;
  const paginationQuery = new URLSearchParams(query);
  if (data) {
    paginationQuery.set('from', data.from);
    paginationQuery.set('to', data.to);
  }
  return (
    <>
      <PageHeader title="Payout batches" />
      <PayoutNav attention={false} />
      <form
        action="/payouts"
        method="get"
        aria-label="Filter payout batches"
        className="rounded-xl border bg-card p-4"
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1 text-sm font-medium">
            <label htmlFor="payout-batch-status">Status</label>
            <select
              id="payout-batch-status"
              className={input}
              name="status"
              defaultValue={typeof raw.status === 'string' ? raw.status : ''}
            >
              <option value="">Any status</option>
              {PAYOUT_STATUS.map((status) => (
                <option key={status} value={status}>
                  {getStatusPresentation('payout', status).label}
                </option>
              ))}
            </select>
          </div>
          <label className="flex flex-col gap-1 text-sm font-medium">
            From (Sydney)
            <input
              className={input}
              type="date"
              name="from"
              defaultValue={
                typeof raw.from === 'string' ? raw.from : (data?.from ?? '')
              }
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Through (Sydney)
            <input
              className={input}
              type="date"
              name="to"
              defaultValue={
                typeof raw.to === 'string' ? raw.to : (data?.to ?? '')
              }
            />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="submit">Apply filters</Button>
          <Link href="/payouts" prefetch={false} className={recordLinkClass}>
            Reset filters
          </Link>
        </div>
      </form>
      {data ? (
        <>
          {data.rows.length ? (
            <ReadOnlyTable
              caption="Payout batches"
              columns={[
                'Batch',
                'Scheduled cut-off',
                'Status',
                'Recorded batch total',
              ]}
              rows={data.rows.map((row) => ({
                key: row.reference,
                cells: [
                  <Link
                    key="batch"
                    href={`/payouts/batches/${row.reference}`}
                    prefetch={false}
                    className={recordLinkClass}
                  >
                    {row.reference}
                  </Link>,
                  <RecordedDate key="cutoff" value={row.scheduledCutoff} />,
                  <StatusBadge
                    key="status"
                    kind="payout"
                    status={row.status}
                  />,
                  <FinancialAmount
                    key="total"
                    amount={row.recordedTotalCents}
                  />,
                ],
              }))}
            />
          ) : (
            <EmptyState
              title="No payout batches match these filters"
              description="Try a different date range or status."
            />
          )}
          <NextPayoutPage
            path="/payouts"
            query={paginationQuery}
            section="cursor"
            cursor={data.nextCursor}
            hrefLabel="Batch pages"
          />
        </>
      ) : (
        <ErrorState
          title={
            result.status === 'invalid'
              ? 'Payout filters could not be applied'
              : 'Could not load payout batches'
          }
          action={
            <Link href="/payouts" prefetch={false} className={recordLinkClass}>
              Reset and reload
            </Link>
          }
        />
      )}
    </>
  );
}

export function PayoutAttentionDirectory({
  result,
  query,
}: {
  result: PayoutAttentionResult;
  query: URLSearchParams;
}) {
  const data = result.status === 'ready' ? result.data : null;
  return (
    <>
      <PageHeader
        title="Payouts needing attention"
        description="Open issues across all payout periods."
      />
      <PayoutNav attention />
      {data ? (
        <>
          <section className="space-y-3" aria-label="Batch item issues">
            <h2 className="text-lg font-semibold">Batch item issues</h2>
            {data.items.rows.length ? (
              <ReadOnlyTable
                caption="Batch item issues"
                columns={[
                  'Item',
                  'Entitlement',
                  'Attention age',
                  'Provider deadline',
                  'Next action and retry',
                  'Latest admin notice',
                ]}
                rows={data.items.rows.map((row) => ({
                  key: row.reference,
                  cells: [
                    <div key="item" className="min-w-32 space-y-1">
                      <Link
                        href={`/payouts/items/${row.reference}`}
                        prefetch={false}
                        className={recordLinkClass}
                      >
                        Payout item
                      </Link>
                      <div>
                        <StatusBadge kind="payout" status={row.status} />
                      </div>
                    </div>,
                    <Money key="amount" amount={row.amountCents} />,
                    attentionAge(row.attentionSince, data.serverNow),
                    <RecordedDate key="deadline" value={row.holdingDeadline} />,
                    <div key="action" className="min-w-48 space-y-1">
                      <p className="font-medium">
                        {retryLabel[row.retryState]}
                      </p>
                      {row.reason && (
                        <p className="capitalize text-muted-foreground">
                          {words(row.reason)}
                        </p>
                      )}
                      {row.nextAction && <p>{row.nextAction}</p>}
                      {row.checkAfter && (
                        <p className="text-xs text-muted-foreground">
                          Recheck <RecordedDate value={row.checkAfter} />
                        </p>
                      )}
                    </div>,
                    <RecordedDate
                      key="alert"
                      value={row.latestAlertAt}
                      fallback="None recorded"
                    />,
                  ],
                }))}
              />
            ) : (
              <EmptyState title="No batch items need attention" />
            )}
            <NextPayoutPage
              path="/payouts/attention"
              query={query}
              section="items"
              cursor={data.items.nextCursor}
              hrefLabel="Batch item issue pages"
            />
          </section>
          <section className="space-y-3" aria-label="Unqueued account holds">
            <h2 className="text-lg font-semibold">Unqueued account holds</h2>
            {data.holds.rows.length ? (
              <ReadOnlyTable
                caption="Unqueued account holds"
                columns={[
                  'Account hold',
                  'Held entitlement',
                  'Attention age',
                  'Next action',
                  'Latest admin notice',
                ]}
                rows={data.holds.rows.map((row) => ({
                  key: row.reference,
                  cells: [
                    <Link
                      key="hold"
                      href={`/payouts/holds/${row.reference}`}
                      prefetch={false}
                      className={recordLinkClass}
                    >
                      Account hold
                    </Link>,
                    <Money key="amount" amount={row.amountCents} />,
                    attentionAge(row.attentionSince, data.serverNow),
                    <div key="action" className="min-w-48">
                      <p>{row.reason}</p>
                      <p className="mt-1 text-muted-foreground">
                        {row.nextAction}
                      </p>
                    </div>,
                    <RecordedDate
                      key="alert"
                      value={row.latestAlertAt}
                      fallback="None recorded"
                    />,
                  ],
                }))}
              />
            ) : (
              <EmptyState title="No unqueued account holds" />
            )}
            <NextPayoutPage
              path="/payouts/attention"
              query={query}
              section="holds"
              cursor={data.holds.nextCursor}
              hrefLabel="Account hold pages"
            />
          </section>
        </>
      ) : (
        <ErrorState
          title={
            result.status === 'invalid'
              ? 'This payout page is unavailable'
              : 'Could not load payout issues'
          }
          action={
            <Link
              href="/payouts/attention"
              prefetch={false}
              className={recordLinkClass}
            >
              Reload attention queue
            </Link>
          }
        />
      )}
    </>
  );
}
