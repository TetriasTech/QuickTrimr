import { PageHeader } from '@/components/admin/layout';
import { ClientDirectory } from '@/features/clients/directory-screen';
import { readClientDirectory } from '@/features/clients/read-clients';

export default async function ClientsPage() {
  const result = await readClientDirectory({});
  return (
    <>
      <PageHeader
        title="Customers"
        description="Find a customer by name or reference and review their account history."
      />
      <ClientDirectory initial={result} />
    </>
  );
}
