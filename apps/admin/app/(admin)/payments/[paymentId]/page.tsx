import { FinancialDetail } from '@/features/financial/detail';
import { readFinancialDetail } from '@/features/financial/read-financial';

export default async function PaymentPage({
  params,
  searchParams,
}: {
  params: Promise<{ paymentId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ paymentId }, query] = await Promise.all([params, searchParams]);
  const result = await readFinancialDetail('payments', paymentId, query);
  return (
    <FinancialDetail
      kind="payments"
      result={result}
      selectedRefund={typeof query.refund === 'string'}
    />
  );
}
