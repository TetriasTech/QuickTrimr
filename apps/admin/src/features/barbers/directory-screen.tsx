'use client';

// Search and pagination interactivity submit to the guarded server action.
import { RELIABILITY_LEVEL, VERIFICATION_STATUS } from '@quicktrimr/shared';
import { getStatusPresentation } from '@quicktrimr/ui/presentation';
import { useState, useTransition } from 'react';

import {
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

import { searchBarbers } from './actions';

import type { BarberDirectoryResult } from './read-barbers';

function StatusFilter({
  label,
  kind,
  options,
  value,
  onChange,
}: {
  label: string;
  kind: 'verification' | 'reliability';
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1 text-sm font-medium">
      <label htmlFor={`barber-${kind}`}>{label}</label>
      <select
        id={`barber-${kind}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 rounded-md border bg-background px-3"
      >
        <option value="">Any {label.toLowerCase()}</option>
        {options.map((item) => (
          <option key={item} value={item}>
            {getStatusPresentation(kind, item).label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function BarberDirectory({
  initial,
}: {
  initial: BarberDirectoryResult;
}) {
  const [result, setResult] = useState(initial);
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState('');
  const [verification, setVerification] = useState('');
  const [reliability, setReliability] = useState('');

  function load(input: unknown) {
    startTransition(async () => setResult(await searchBarbers(input)));
  }

  function page(next: boolean) {
    if (result.status !== 'ready') return;
    const cursor = next ? result.page.nextCursor : null;
    setSearch(result.filters.search ?? '');
    setVerification(result.filters.verification ?? '');
    setReliability(result.filters.reliability ?? '');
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
          if (!pending)
            load({
              search,
              verification: verification || undefined,
              reliability: reliability || undefined,
            });
        }}
        className="flex flex-wrap items-end gap-3"
        aria-label="Search barbers"
      >
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm font-medium">
          Name or barber reference
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-10 rounded-md border bg-background px-3"
            placeholder="Start of a name or exact reference"
          />
        </label>
        <StatusFilter
          label="Verification"
          kind="verification"
          options={VERIFICATION_STATUS}
          value={verification}
          onChange={setVerification}
        />
        <StatusFilter
          label="Reliability"
          kind="reliability"
          options={RELIABILITY_LEVEL}
          value={reliability}
          onChange={setReliability}
        />
        <Button type="submit" disabled={pending}>
          Search
        </Button>
      </form>
      {pending ? (
        <LoadingState label="Loading barbers…" />
      ) : result.status === 'invalid' ? (
        <ErrorState
          title="Search could not be applied"
          description="Shorten the name or search again from the first page."
        />
      ) : result.status === 'unavailable' ? (
        <ErrorState title="Could not load barbers" />
      ) : (
        <>
          {result.page.rows.length > 0 ? (
            <ReadOnlyTable
              caption="Barber directory"
              columns={[
                'Barber',
                'Reference',
                'Joined (Sydney)',
                'Verification',
                'Reliability',
              ]}
              rows={result.page.rows.map((row) => ({
                key: row.reference,
                cells: [
                  <a
                    key="barber"
                    href={`/barbers/${row.reference}`}
                    className={recordLinkClass}
                  >
                    {row.displayName ?? 'Unnamed barber'}
                    <span className="sr-only"> ({row.reference})</span>
                  </a>,
                  <span key="reference" className="font-mono text-xs">
                    {row.reference}
                  </span>,
                  <RecordDate key="date" value={row.joinedAt} />,
                  <StatusBadge
                    key="verify"
                    kind="verification"
                    status={row.verificationStatus}
                  />,
                  <StatusBadge
                    key="reliability"
                    kind="reliability"
                    status={row.reliabilityLevel}
                  />,
                ],
              }))}
            />
          ) : (
            <EmptyState
              title="No barbers found"
              description="Try a different name, reference or filter."
            />
          )}
          {(result.afterId || result.page.nextCursor) && (
            <nav className="flex gap-2" aria-label="Barber pages">
              {result.afterId && (
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => page(false)}
                >
                  First page
                </Button>
              )}
              {result.page.nextCursor && (
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => page(true)}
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
