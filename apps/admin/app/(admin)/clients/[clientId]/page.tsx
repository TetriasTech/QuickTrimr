import { ErrorState } from '@/components/admin/states';
import { CustomerDirectoryLink } from '@/features/clients/customer-presentation';
import { ClientDetail } from '@/features/clients/detail-screen';
import { readClientDetail } from '@/features/clients/read-clients';

export default async function ClientDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ clientId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ clientId }, { section, afterAt, afterId }] = await Promise.all([
    params,
    searchParams,
  ]);
  const result = await readClientDetail({
    clientId,
    section,
    afterAt,
    afterId,
  });
  if (result.status === 'ready') {
    return (
      <ClientDetail
        detail={result.detail}
        hasCursor={Boolean(result.afterId)}
      />
    );
  }
  return (
    <ErrorState
      title={
        result.status === 'invalid'
          ? 'Invalid customer page'
          : 'Could not load customer'
      }
      action={<CustomerDirectoryLink />}
    />
  );
}
