import { PageHeader } from '@/components/admin/layout';
import { BarberDirectory } from '@/features/barbers/directory-screen';
import { readBarberDirectory } from '@/features/barbers/read-barbers';

export default async function BarbersPage() {
  const result = await readBarberDirectory({});
  return (
    <>
      <PageHeader
        title="Barbers"
        description="Find a barber and review discovery, reliability and payouts."
      />
      <BarberDirectory initial={result} />
    </>
  );
}
