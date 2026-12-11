import {
  OverviewInvalidRange,
  OverviewScreen,
} from '@/features/overview/overview-screen';
import { readOverview } from '@/features/overview/read-overview';

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const result = await readOverview(params);
  if (result.status === 'invalid') {
    return (
      <OverviewInvalidRange
        message={result.error}
        from={typeof params.from === 'string' ? params.from : undefined}
        to={typeof params.to === 'string' ? params.to : undefined}
      />
    );
  }
  return (
    <OverviewScreen
      overview={result.overview}
      notice={result.notice}
      payoutNoticeAt={result.payoutNoticeAt}
    />
  );
}
