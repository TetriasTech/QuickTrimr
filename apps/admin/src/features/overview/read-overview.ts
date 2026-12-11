import 'server-only';
import {
  adminViewPlatformAnalyticsRequestSchema,
  adminViewPlatformAnalyticsResponseSchema,
  latestDisputeNoticeResponseSchema,
  latestPayoutAttentionNoticeSchema,
} from '@quicktrimr/validation';
import { cookies } from 'next/headers';

import { createAdminProvider } from '@/lib/auth/provider';
import { requireAdmin } from '@/lib/auth/require-admin';

export async function readOverview(
  params: Record<string, string | string[] | undefined>,
) {
  await requireAdmin();
  const parsed = adminViewPlatformAnalyticsRequestSchema.safeParse(params);
  if (!parsed.success)
    return {
      status: 'invalid',
      error: 'Choose a valid date range or return to the first page.',
    } as const;

  const store = await cookies();
  const provider = createAdminProvider({ getAll: () => store.getAll() });
  const { from, to, attention, afterAt, afterId } = parsed.data;
  const result = await provider.rpc('admin_view_platform_analytics', {
    p_from: from ?? null,
    p_to: to ?? null,
    p_attention: attention ?? null,
    p_after_at: afterAt ?? null,
    p_after_id: afterId ?? null,
  });
  if (result.error?.code === 'PT422') {
    return {
      status: 'invalid',
      error:
        result.error.message === 'invalid_date_range'
          ? 'Choose an end date on or after the start date and keep the range within the allowed limit.'
          : 'Choose a valid date range or return to the first page.',
    } as const;
  }
  if (result.error) throw new Error('Admin overview unavailable.');

  const overview = adminViewPlatformAnalyticsResponseSchema.parse(result.data);
  const [noticeResult, payoutResult] = await Promise.all([
    provider.rpc('get_latest_dispute_notice'),
    provider.rpc('get_latest_payout_attention_notice'),
  ]);
  if (noticeResult.error || payoutResult.error)
    throw new Error('Admin attention notices unavailable.');
  const { notice } = latestDisputeNoticeResponseSchema.parse(noticeResult.data);
  const { occurredAt: payoutNoticeAt } =
    latestPayoutAttentionNoticeSchema.parse(payoutResult.data);
  return { status: 'ready', overview, notice, payoutNoticeAt } as const;
}
