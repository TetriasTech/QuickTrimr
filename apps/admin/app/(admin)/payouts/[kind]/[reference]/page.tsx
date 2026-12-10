import { notFound } from 'next/navigation';

import { PayoutRecord } from '@/features/payouts/detail';
import { safeSearch } from '@/features/payouts/payout-presentation';
import { readPayoutRecord } from '@/features/payouts/read-payouts';

import type { PayoutSearch } from '@/features/payouts/read-payouts';

const kinds = { batches: 'batch', items: 'item', holds: 'hold' } as const;
export default async function PayoutDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string; reference: string }>;
  searchParams: Promise<PayoutSearch>;
}) {
  const [{ kind, reference }, query] = await Promise.all([
    params,
    searchParams,
  ]);
  if (kind !== 'batches' && kind !== 'items' && kind !== 'holds') notFound();
  return (
    <PayoutRecord
      path={`/payouts/${kind}/${reference}`}
      query={safeSearch(query)}
      result={await readPayoutRecord(kinds[kind], reference, query)}
    />
  );
}
