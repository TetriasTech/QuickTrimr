import Link from 'next/link';

import { PageHeader } from '@/components/admin/layout';
import { Money, recordLinkClass } from '@/components/admin/presentation';
import { EmptyState, ErrorState } from '@/components/admin/states';
import { ReadOnlyTable } from '@/components/admin/table-surface';
import { readCategories } from '@/features/service-categories/read-categories';

const path = '/service-categories';
export default async function CategoriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const data = await readCategories(await searchParams);
  return (
    <>
      <PageHeader
        title="Service categories"
        actions={
          <Link href={path + '/new'} className={recordLinkClass}>
            New category
          </Link>
        }
      />
      <nav aria-label="Category status" className="flex gap-4">
        <Link
          href={path}
          prefetch={false}
          className={recordLinkClass}
          aria-current={data?.status === 'current' ? 'page' : undefined}
        >
          Active
        </Link>
        <Link
          href={path + '?status=archived'}
          prefetch={false}
          className={recordLinkClass}
          aria-current={data?.status === 'archived' ? 'page' : undefined}
        >
          Archived
        </Link>
      </nav>
      {data ? (
        <>
          {data.rows.length ? (
            <ReadOnlyTable
              caption="Service categories"
              columns={['Category', 'Slug', 'Order', 'Minimum', 'Maximum']}
              rows={data.rows.map((category) => ({
                key: category.id,
                cells: [
                  <Link
                    key="name"
                    href={`${path}/${category.id}`}
                    className={recordLinkClass}
                    prefetch={false}
                  >
                    {category.displayName}
                  </Link>,
                  category.slug,
                  category.displayOrder,
                  <Money key="min" amount={category.minPriceCents} />,
                  <Money key="max" amount={category.maxPriceCents} />,
                ],
              }))}
            />
          ) : (
            <EmptyState
              title={
                data.status === 'current'
                  ? 'No active service categories'
                  : 'No archived service categories'
              }
            />
          )}
          {(data.after || data.nextCursor) && (
            <nav className="flex gap-4" aria-label="Category pages">
              {data.after && (
                <Link
                  href={`${path}?status=${data.status}`}
                  className={recordLinkClass}
                  prefetch={false}
                >
                  First page
                </Link>
              )}
              {data.nextCursor && (
                <Link
                  href={`${path}?status=${data.status}&after=${data.nextCursor}`}
                  className={recordLinkClass}
                  prefetch={false}
                >
                  Next page
                </Link>
              )}
            </nav>
          )}
        </>
      ) : (
        <ErrorState
          title="Could not load service categories"
          action={
            <Link href={path} className={recordLinkClass}>
              Reset category list
            </Link>
          }
        />
      )}
    </>
  );
}
