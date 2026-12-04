'use client';

// Search and pagination interactivity submit to the guarded server action.
import { ADMIN_CLIENT_SETUP_FILTERS } from '@quicktrimr/shared';
import { useState, useTransition } from 'react';

import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '@/components/admin/states';
import { ReadOnlyTable } from '@/components/admin/table-surface';
import { Button } from '@/components/ui/button';

import { searchClients } from './actions';
import { CustomerDate, customerLinkClass } from './customer-presentation';

import type { DirectoryResult } from './read-clients';

const columns = ['Customer', 'Reference', 'Joined (Sydney)', 'Setup'];
const filters = {
  all: 'Any status',
  complete: 'Complete',
  incomplete: 'Incomplete',
};

export function ClientDirectory({ initial }: { initial: DirectoryResult }) {
  const [result, setResult] = useState(initial);
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState('');
  const [setup, setSetup] = useState('all');

  function load(input: unknown) {
    startTransition(async () => setResult(await searchClients(input)));
  }

  function navigate(next: boolean) {
    if (result.status !== 'ready') return;
    const cursor = next ? result.page.nextCursor : null;
    setSearch(result.filters.search ?? '');
    setSetup(result.filters.setup ?? 'all');
    load({
      ...result.filters,
      afterAt: cursor?.createdAt,
      afterId: cursor?.reference,
    });
  }

  return (
    <div className="space-y-4">
      <form
        method="post"
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending) load({ search, setup });
        }}
        className="flex flex-wrap items-end gap-3"
        aria-label="Search customers"
      >
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm font-medium">
          Name or customer reference
          <input
            name="search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-10 rounded-md border bg-background px-3"
            placeholder="Start of a name or exact reference"
          />
        </label>
        <div className="flex flex-col gap-1 text-sm font-medium">
          <label htmlFor="customer-setup-filter">Setup</label>
          <select
            id="customer-setup-filter"
            name="setup"
            value={setup}
            onChange={(event) => setSetup(event.target.value)}
            className="h-10 rounded-md border bg-background px-3"
          >
            {ADMIN_CLIENT_SETUP_FILTERS.map((filter) => (
              <option key={filter} value={filter}>
                {filters[filter]}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" disabled={pending}>
          Search
        </Button>
      </form>
      {pending ? (
        <LoadingState label="Loading customers…" />
      ) : result.status === 'invalid' ? (
        <ErrorState
          title="Search could not be applied"
          description="Shorten the search or submit it again from the first page."
        />
      ) : result.status === 'unavailable' ? (
        <ErrorState title="Could not load customers" />
      ) : (
        <>
          {result.page.rows.length > 0 ? (
            <ReadOnlyTable
              caption="Customer directory"
              columns={columns}
              rows={result.page.rows.map((row) => ({
                key: row.reference,
                cells: [
                  <a
                    key="customer"
                    href={`/clients/${row.reference}`}
                    className={customerLinkClass}
                  >
                    {row.displayName ?? 'Unnamed customer'}
                    <span className="sr-only"> ({row.reference})</span>
                  </a>,
                  <span key="reference" className="font-mono text-xs">
                    {row.reference}
                  </span>,
                  <CustomerDate key="date" value={row.joinedAt} />,
                  row.onboardingComplete ? 'Complete' : 'Incomplete',
                ],
              }))}
            />
          ) : (
            <EmptyState
              title="No customers found"
              description="Try a different name, reference or setup filter."
            />
          )}
          {(result.afterId || result.page.nextCursor) && (
            <nav className="flex gap-2" aria-label="Customer pages">
              {result.afterId && (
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
