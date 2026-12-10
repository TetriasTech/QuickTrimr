import { FinancialDirectory } from '@/features/financial/directory';
import { readFinancialList } from '@/features/financial/read-financial';

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filters = await searchParams;
  return (
    <FinancialDirectory
      kind="payments"
      raw={filters}
      result={await readFinancialList('payments', filters)}
    />
  );
}
