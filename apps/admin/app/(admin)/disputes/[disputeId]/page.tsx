import { ErrorState } from '@/components/admin/states';
import {
  DisputeDetail,
  DisputeQueueLink,
} from '@/features/disputes/detail-screen';
import { readDisputeDetail } from '@/features/disputes/read-disputes';

export default async function DisputeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ disputeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ disputeId }, { section, cursor }] = await Promise.all([
    params,
    searchParams,
  ]);
  const result = await readDisputeDetail({ disputeId, section, cursor });
  if (result.status === 'ready') {
    return (
      <DisputeDetail
        detail={result.detail}
        hasCursor={Boolean(result.cursor)}
        resolution={result.resolution}
      />
    );
  }
  return (
    <ErrorState
      title={
        result.status === 'invalid'
          ? 'Invalid dispute page'
          : 'Could not load dispute'
      }
      action={<DisputeQueueLink />}
    />
  );
}
