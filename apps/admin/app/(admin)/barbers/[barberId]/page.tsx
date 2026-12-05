import { ErrorState } from '@/components/admin/states';
import {
  BarberDetail,
  BarberDirectoryLink,
} from '@/features/barbers/detail-screen';
import { readBarberDetail } from '@/features/barbers/read-barbers';

export default async function BarberDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ barberId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ barberId }, { section, afterAt, afterId }] = await Promise.all([
    params,
    searchParams,
  ]);
  const result = await readBarberDetail({
    barberId,
    section,
    afterAt,
    afterId,
  });
  if (result.status === 'ready')
    return (
      <BarberDetail
        detail={result.detail}
        hasCursor={Boolean(result.afterId)}
      />
    );
  return (
    <ErrorState
      title={
        result.status === 'invalid'
          ? 'Invalid barber page'
          : 'Could not load barber'
      }
      action={<BarberDirectoryLink />}
    />
  );
}
