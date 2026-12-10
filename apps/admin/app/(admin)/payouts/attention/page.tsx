import { PayoutAttentionDirectory } from '@/features/payouts/directories';
import { safeSearch } from '@/features/payouts/payout-presentation';
import { readPayoutAttention } from '@/features/payouts/read-payouts';

import type { PayoutSearch } from '@/features/payouts/read-payouts';

export default async function PayoutAttentionPage({
  searchParams,
}: {
  searchParams: Promise<PayoutSearch>;
}) {
  const raw = await searchParams;
  return (
    <PayoutAttentionDirectory
      result={await readPayoutAttention(raw)}
      query={safeSearch(raw)}
    />
  );
}
