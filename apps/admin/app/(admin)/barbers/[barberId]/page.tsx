import { DetailPanel } from '@/components/admin/layout';
import { recordLinkClass } from '@/components/admin/presentation';
import { ErrorState } from '@/components/admin/states';
import {
  BarberDetail,
  BarberDirectoryLink,
} from '@/features/barbers/detail-screen';
import { readBarberDetail } from '@/features/barbers/read-barbers';
import { readReliabilityContext } from '@/features/barbers/reliability-actions';
import { ReliabilityControls } from '@/features/barbers/reliability-controls';

export default async function BarberDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ barberId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ barberId }, { section, afterAt, afterId, correction }] =
    await Promise.all([params, searchParams]);
  const result = await readBarberDetail({
    barberId,
    section,
    afterAt,
    afterId,
  });
  if (result.status === 'ready') {
    const correctionId =
      typeof correction === 'string' ? correction : undefined;
    const reliability = result.detail.section === 'reliability';
    const context = reliability
      ? await readReliabilityContext(barberId, correctionId)
      : null;
    return (
      <BarberDetail
        detail={result.detail}
        hasCursor={Boolean(result.afterId)}
        reliabilityActions={
          reliability && (
            <div id="reliability-actions">
              <DetailPanel title="Reliability actions">
                {context ? (
                  <ReliabilityControls
                    barberId={barberId}
                    context={context}
                    correctionId={correctionId}
                  />
                ) : (
                  <ErrorState
                    title="Could not load reliability review"
                    action={
                      <a
                        href={`/barbers/${barberId}?section=reliability#reliability-actions`}
                        className={recordLinkClass}
                      >
                        Reload reliability review
                      </a>
                    }
                  />
                )}
              </DetailPanel>
            </div>
          )
        }
      />
    );
  }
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
