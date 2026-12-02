import { latestDisputeNoticeResponseSchema } from '@quicktrimr/validation';
import { cookies } from 'next/headers';

import { StatusBadge } from '@/components/admin/presentation';
import { EmptyState } from '@/components/admin/states';
import { createAdminProvider } from '@/lib/auth/provider';
import { requireAdmin } from '@/lib/auth/require-admin';

export default async function AdminPage() {
  await requireAdmin();
  const store = await cookies();
  const provider = createAdminProvider({ getAll: () => store.getAll() });
  const result = await provider.rpc('get_latest_dispute_notice');
  if (result.error) throw new Error('Dispute notice unavailable.');
  const { notice } = latestDisputeNoticeResponseSchema.parse(result.data);

  return (
    <section aria-labelledby="admin-heading" className="space-y-6">
      <h1 id="admin-heading" className="text-3xl font-semibold">
        Admin workspace
      </h1>
      {notice ? (
        <section
          aria-labelledby="dispute-notice-heading"
          className="max-w-2xl space-y-4 rounded-xl border bg-card p-6"
        >
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="dispute-notice-heading" className="text-lg font-semibold">
              Latest active dispute
            </h2>
            <StatusBadge kind="dispute" status={notice.status} />
          </div>
          <dl>
            <dt className="text-sm text-muted-foreground">Dispute reference</dt>
            <dd className="mt-1 font-mono text-sm break-all">
              {notice.disputeId}
            </dd>
          </dl>
        </section>
      ) : (
        <EmptyState title="No active disputes" />
      )}
    </section>
  );
}
