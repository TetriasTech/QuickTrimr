import { FinancialDirectory } from '@/features/financial/directory';
import { readFinancialList } from '@/features/financial/read-financial';

export default async function EarningsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filters = await searchParams;
  return (
    <FinancialDirectory
      kind="earnings"
      raw={filters}
      result={await readFinancialList('earnings', filters)}
    />
  );
}
