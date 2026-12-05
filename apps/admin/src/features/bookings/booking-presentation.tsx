import { BOOKING_TYPE_VALUE } from '@quicktrimr/shared';

import { recordLinkClass } from '@/components/admin/presentation';

import type { BookingType } from '@quicktrimr/shared';
import type { ReactNode } from 'react';

export const bookingTypeLabel = {
  [BOOKING_TYPE_VALUE.AVAILABLE_NOW]: 'Available Now',
  [BOOKING_TYPE_VALUE.SCHEDULED]: 'Scheduled',
} as const satisfies Record<BookingType, string>;

export function BookingDirectoryLink() {
  return (
    // eslint-disable-next-line @next/next/no-html-link-for-pages -- Full navigation runs an audited read.
    <a href="/bookings" className={recordLinkClass}>
      All bookings
    </a>
  );
}

export function BookingFacts({
  rows,
}: {
  rows: readonly (readonly [string, ReactNode])[];
}) {
  return (
    <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-1 wrap-anywhere text-sm">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
