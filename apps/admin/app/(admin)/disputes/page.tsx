import { PageHeader } from '@/components/admin/layout';
import { DisputeQueue } from '@/features/disputes/dispute-queue';
import { readDisputeQueue } from '@/features/disputes/read-disputes';

export default async function DisputesPage() {
  const initial = await readDisputeQueue({});
  return (
    <>
      <PageHeader
        title="Disputes"
        description="Review reports, booking activity and held earnings."
      />
      <DisputeQueue initial={initial} />
    </>
  );
}
