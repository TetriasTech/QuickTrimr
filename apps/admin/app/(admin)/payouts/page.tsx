import { PayoutBatchDirectory } from '@/features/payouts/directories';
import { safeSearch } from '@/features/payouts/payout-presentation';
import { readPayoutBatches } from '@/features/payouts/read-payouts';

import type { PayoutSearch } from '@/features/payouts/read-payouts';

export default async function PayoutsPage({
  searchParams,
}: {
  searchParams: Promise<PayoutSearch>;
}) {
  const raw = await searchParams;
  return (
    <PayoutBatchDirectory
      result={await readPayoutBatches(raw)}
      raw={raw}
      query={safeSearch(raw)}
    />
  );
}
