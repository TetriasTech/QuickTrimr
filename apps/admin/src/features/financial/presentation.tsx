import Link from 'next/link';

import { Money, recordLinkClass } from '@/components/admin/presentation';

import type { IntegerCents } from '@quicktrimr/shared';

export function FinancialAmount({
  amount,
  incomplete,
}: {
  amount: IntegerCents | null;
  incomplete?: number;
}) {
  return amount === null ? (
    <span>
      Unavailable{incomplete === undefined ? '' : ` · ${incomplete} affected`}
    </span>
  ) : (
    <Money amount={amount} />
  );
}

export function FinancialReference({
  href,
  reference,
}: {
  href: string;
  reference: string;
}) {
  return (
    <Link
      href={href}
      prefetch={false}
      className={`${recordLinkClass} wrap-anywhere`}
    >
      {reference}
    </Link>
  );
}
