import Link from 'next/link';

import { RecordDate, recordLinkClass } from '@/components/admin/presentation';

import type { AdminPayoutItem } from '@quicktrimr/validation';

export function PayoutNav({ attention }: { attention: boolean }) {
  return (
    <nav aria-label="Payout views" className="flex flex-wrap gap-2">
      {(
        [
          ['/payouts', 'Batch history', !attention],
          ['/payouts/attention', 'Needs attention', attention],
        ] as const
      ).map(([url, label, current]) => (
        <Link
          key={url}
          href={url}
          prefetch={false}
          aria-current={current ? 'page' : undefined}
          className="rounded-md border bg-card px-4 py-2 text-sm font-semibold hover:bg-muted aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground"
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function NextPayoutPage({
  path,
  query,
  section,
  cursor,
  hrefLabel,
}: {
  path: string;
  query: URLSearchParams;
  section: string;
  cursor: string | null;
  hrefLabel: string;
}) {
  const first = new URLSearchParams(query);
  first.delete(section);
  const next = new URLSearchParams(first);
  if (cursor) next.set(section, cursor);
  if (!query.has(section) && !cursor) return null;
  return (
    <nav aria-label={hrefLabel} className="flex flex-wrap gap-4">
      {query.has(section) && (
        <Link
          href={`${path}?${first}`}
          prefetch={false}
          className={recordLinkClass}
        >
          First page
        </Link>
      )}
      {cursor && (
        <Link
          href={`${path}?${next}`}
          prefetch={false}
          className={recordLinkClass}
        >
          Next page
        </Link>
      )}
    </nav>
  );
}

export function RecordedDate({
  value,
  fallback = 'Unavailable',
}: {
  value: string | null;
  fallback?: string;
}) {
  return value ? <RecordDate value={value} /> : fallback;
}

export function attentionAge(from: string, now: string) {
  const minutes = Math.max(
    0,
    Math.floor((Date.parse(now) - Date.parse(from)) / 60_000),
  );
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return `${days}d ${hours}h`;
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

export const retryLabel: Record<AdminPayoutItem['retryState'], string> = {
  bank_confirmed: 'Bank payment confirmed',
  reconciling: 'Awaiting Stripe reconciliation',
  blocked: 'Action required before retry',
  awaiting_return: 'Awaiting verified return of funds',
  scheduled_review: 'Conditional scheduled recheck',
  awaiting_processing: 'Awaiting processing',
};

export function bankLabel(state: AdminPayoutItem['bankState']) {
  switch (state) {
    case 'paid':
      return 'Bank payment confirmed';
    case 'failed':
      return 'Bank payout failed';
    case 'canceled':
      return 'Bank payout cancelled';
    case 'awaiting_confirmation':
      return 'Awaiting bank confirmation';
    default:
      return 'No bank payout recorded';
  }
}

export function words(value: string) {
  return value.replace(/[_.]/g, ' ');
}

export function safeSearch(raw: Record<string, string | string[] | undefined>) {
  return new URLSearchParams(
    Object.entries(raw).flatMap(([key, value]) =>
      typeof value === 'string' && value ? [[key, value]] : [],
    ),
  );
}
