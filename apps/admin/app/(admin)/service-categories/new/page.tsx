import Link from 'next/link';

import { PageHeader } from '@/components/admin/layout';
import { recordLinkClass } from '@/components/admin/presentation';
import { CategoryEditor } from '@/features/service-categories/category-editor';
import { requireAdmin } from '@/lib/auth/require-admin';

export default async function NewCategory() {
  await requireAdmin();
  return (
    <>
      <Link href="/service-categories" className={recordLinkClass}>
        Service categories
      </Link>
      <PageHeader title="New service category" />
      <CategoryEditor />
    </>
  );
}
