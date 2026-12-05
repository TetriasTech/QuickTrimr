'use client';

// Client interactivity: filter and page the guarded queue with a pending state.
import { ADMIN_DISPUTE_FILTER_VALUE } from '@quicktrimr/shared';
import { getStatusPresentation } from '@quicktrimr/ui/presentation';
import { adminDisputeStatusFilterSchema } from '@quicktrimr/validation';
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

import { listDisputes } from './actions';

import type { DisputeQueueResult } from './read-disputes';

const relativeTime = new Intl.RelativeTimeFormat('en-AU');
const minuteMs = 60_000;
const hourMs = 60 * minuteMs;
const dayMs = 24 * hourMs;

function disputeAge(createdAt: string, evaluatedAt: string) {
  const elapsedMs = Math.max(
    0,
    Date.parse(evaluatedAt) - Date.parse(createdAt),
  );
  if (elapsedMs >= dayMs)
    return relativeTime.format(-Math.floor(elapsedMs / dayMs), 'day');
  if (elapsedMs >= hourMs)
    return relativeTime.format(-Math.floor(elapsedMs / hourMs), 'hour');
  return relativeTime.format(-Math.floor(elapsedMs / minuteMs), 'minute');
}

function filterLabel(
  filter: (typeof adminDisputeStatusFilterSchema.options)[number],
) {
  if (filter === ADMIN_DISPUTE_FILTER_VALUE.ACTIVE)
    return 'Active (Open and Under review)';
  if (filter === ADMIN_DISPUTE_FILTER_VALUE.ALL) return 'All disputes';
  return getStatusPresentation('dispute', filter).label;
}

export function DisputeQueue({ initial }: { initial: DisputeQueueResult }) {
  const [result, setResult] = useState(initial);
  const [filter, setFilter] = useState<string>(
    ADMIN_DISPUTE_FILTER_VALUE.ACTIVE,
  );
  const [pending, startTransition] = useTransition();

  function load(statusFilter: string, cursor?: string) {
    setFilter(statusFilter);
    startTransition(async () =>
      setResult(await listDisputes({ statusFilter, cursor })),
    );
  }

  return (
    <div className="space-y-4">
      <form
        method="post"
        aria-label="Filter disputes"
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending) load(filter);
        }}
      >
        <div className="flex flex-col gap-1 text-sm font-medium">
          <label htmlFor="dispute-status-filter">Status</label>
          <select
            id="dispute-status-filter"
            value={filter}
            disabled={pending}
            onChange={(event) => setFilter(event.target.value)}
            className="h-10 rounded-md border bg-background px-3"
          >
            {adminDisputeStatusFilterSchema.options.map((item) => (
              <option value={item} key={item}>
                {filterLabel(item)}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" disabled={pending}>
          Apply filter
        </Button>
      </form>
      {pending ? (
        <LoadingState label="Loading disputes…" />
      ) : result.status !== 'ready' ? (
        <ErrorState
          title="Could not load disputes"
          description={
            result.status === 'invalid'
              ? 'The queue changed. Reload from the first page.'
              : 'Try loading the queue again.'
          }
          action={
            <Button variant="outline" onClick={() => load(filter)}>
              Reload queue
            </Button>
          }
        />
      ) : (
        <>
          {result.page.results.length ? (
            <ReadOnlyTable
              caption="Dispute queue"
              columns={[
                'Age',
                'Dispute reference',
                'Status',
                'Opened (Sydney)',
                'Held earning',
              ]}
              rows={result.page.results.map((row) => ({
                key: row.disputeId,
                cells: [
                  disputeAge(row.createdAt, result.page.evaluatedAt),
                  <a
                    key="dispute"
                    className={recordLinkClass}
                    href={`/disputes/${row.disputeId}`}
                  >
                    {row.disputeId}
                  </a>,
                  <StatusBadge
                    key="status"
                    kind="dispute"
                    status={row.status}
                  />,
                  <RecordDate key="opened" value={row.createdAt} />,
                  row.heldEarningCents === null ? (
                    '—'
                  ) : (
                    <Money key="held" amount={row.heldEarningCents} />
                  ),
                ],
              }))}
            />
          ) : (
            <EmptyState
              title="No disputes found"
              description="Choose a different status to view other cases."
            />
          )}
          {(result.cursor || result.page.nextCursor) && (
            <nav aria-label="Dispute pages" className="flex gap-2">
              {result.cursor && (
                <Button
                  variant="outline"
                  onClick={() => load(result.statusFilter)}
                >
                  First page
                </Button>
              )}
              {result.page.nextCursor && (
                <Button
                  variant="outline"
                  onClick={() =>
                    load(
                      result.statusFilter,
                      result.page.nextCursor ?? undefined,
                    )
                  }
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
