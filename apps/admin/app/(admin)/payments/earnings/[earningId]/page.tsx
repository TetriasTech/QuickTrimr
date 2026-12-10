import { FinancialDetail } from '@/features/financial/detail';
import { readFinancialDetail } from '@/features/financial/read-financial';

export default async function EarningPage({
  params,
  searchParams,
}: {
  params: Promise<{ earningId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ earningId }, query] = await Promise.all([params, searchParams]);
  const result = await readFinancialDetail('earnings', earningId, query);
  return (
    <FinancialDetail kind="earnings" result={result} selectedRefund={false} />
  );
}
