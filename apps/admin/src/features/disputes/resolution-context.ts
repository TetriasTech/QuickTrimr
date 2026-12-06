import 'server-only';
import { adminResolutionContextSchema } from '@quicktrimr/validation';
import { redirect } from 'next/navigation';

import type { createAdminProvider } from '@/lib/auth/provider';
import type { AdminResolutionContext } from '@quicktrimr/validation';

export type ResolutionView = Omit<AdminResolutionContext, 'pendingRequest'>;

export async function readResolutionContext(
  provider: ReturnType<typeof createAdminProvider>,
  disputeId: string,
  includePendingRequest = false,
) {
  const response = await provider.rpc('admin_dispute_resolution_context', {
    p_dispute_id: disputeId,
    p_include_pending_request: includePendingRequest,
  });
  if (response.status === 401 || response.error?.code === '42501')
    redirect('/login?reason=expired');
  if (response.error) return null;
  const context = adminResolutionContextSchema.safeParse(response.data);
  return context.success ? context.data : null;
}
