import Link from 'next/link';

import { DetailPanel, PageHeader } from '@/components/admin/layout';
import {
  Money,
  RecordDate,
  recordLinkClass,
} from '@/components/admin/presentation';
import { EmptyState, ErrorState } from '@/components/admin/states';
import { ReadOnlyTable } from '@/components/admin/table-surface';
import { CategoryEditor } from '@/features/service-categories/category-editor';
import { readCategory } from '@/features/service-categories/read-categories';

import type { AdminCategoryDetails } from '@quicktrimr/validation';

const actions = {
  'service_category.initialized': 'Initialised',
  'service_category.created': 'Created',
  'service_category.updated': 'Updated',
  'service_category.archived': 'Archived',
};
type Snapshot = NonNullable<AdminCategoryDetails['events'][number]['before']>;
function CategorySnapshot({ value }: { value: Snapshot | null }) {
  if (!value) return '—';
  return (
    <dl className="space-y-1">
      <div>
        <dt className="sr-only">Name</dt>
        <dd>{value.displayName}</dd>
      </div>
      {value.description && (
        <div>
          <dt className="sr-only">Description</dt>
          <dd>{value.description}</dd>
        </div>
      )}
      <div>
        <dt className="inline">Order </dt>
        <dd className="inline">{value.displayOrder}</dd>
      </div>
      <div>
        <dt className="sr-only">Price range</dt>
        <dd>
          <Money amount={value.minPriceCents} /> to{' '}
          <Money amount={value.maxPriceCents} />
        </dd>
      </div>
      <div>
        <dt className="sr-only">Category status</dt>
        <dd>{value.archivedAt ? 'Archived' : 'Active'}</dd>
      </div>
    </dl>
  );
}

export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const data = await readCategory(id, query);
  const path = '/service-categories';
  return (
    <>
      <Link
        href={path + (data?.category.archivedAt ? '?status=archived' : '')}
        className={recordLinkClass}
        prefetch={false}
      >
        Service categories
      </Link>
      {data ? (
        <>
          <PageHeader
            title={data.category.displayName}
            description={
              data.category.archivedAt
                ? 'Archived service category'
                : 'Active service category'
            }
          />
          <CategoryEditor key={data.category.id} category={data.category} />
          <DetailPanel title="Category audit history">
            {data.events.length ? (
              <ReadOnlyTable
                caption="Category audit history"
                columns={[
                  'Recorded (Sydney)',
                  'Action',
                  'Actor',
                  'Before',
                  'After',
                ]}
                rows={data.events.map((event) => ({
                  key: event.id,
                  cells: [
                    <RecordDate key="date" value={event.createdAt} />,
                    actions[event.action],
                    event.actorId ?? 'System',
                    <CategorySnapshot key="before" value={event.before} />,
                    <CategorySnapshot key="after" value={event.after} />,
                  ],
                }))}
              />
            ) : (
              <EmptyState title="No category changes recorded" />
            )}
            {(query.after || data.nextCursor) && (
              <nav className="mt-4 flex gap-4" aria-label="Audit history pages">
                {query.after && (
                  <Link
                    href={`${path}/${id}`}
                    className={recordLinkClass}
                    prefetch={false}
                  >
                    First page
                  </Link>
                )}
                {data.nextCursor && (
                  <Link
                    href={`${path}/${id}?after=${data.nextCursor}`}
                    className={recordLinkClass}
                    prefetch={false}
                  >
                    Next page
                  </Link>
                )}
              </nav>
            )}
          </DetailPanel>
        </>
      ) : (
        <ErrorState
          title="Could not load service category"
          action={
            <Link href={`${path}/${id}`} className={recordLinkClass}>
              Reload category
            </Link>
          }
        />
      )}
    </>
  );
}
