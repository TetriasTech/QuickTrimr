import 'server-only';
import { ADMIN_DISPUTE_FILTER_VALUE } from '@quicktrimr/shared';
import {
  adminGetDisputeDetailRequestSchema,
  adminGetDisputeDetailResponseSchema,
  adminListDisputesRequestSchema,
  adminListDisputesResponseSchema,
} from '@quicktrimr/validation';
import { notFound, redirect } from 'next/navigation';

import { createVerifiedAdminReader } from '@/lib/auth/read-provider';

import { readResolutionContext } from './resolution-context';

export async function readDisputeQueue(input: unknown) {
  const provider = await createVerifiedAdminReader();
  const parsed = adminListDisputesRequestSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' } as const;

  const {
    statusFilter = ADMIN_DISPUTE_FILTER_VALUE.ACTIVE,
    cursor,
    limit,
  } = parsed.data;
  const result = await provider.rpc('admin_list_disputes', {
    p_status: statusFilter,
    p_cursor: cursor ?? null,
    p_limit: limit ?? null,
  });
  if (result.error?.code === '42501') redirect('/login?reason=expired');
  if (result.error?.code === 'PT422') return { status: 'invalid' } as const;
  if (result.error) return { status: 'unavailable' } as const;

  const page = adminListDisputesResponseSchema.safeParse(result.data);
  if (!page.success) return { status: 'unavailable' } as const;
  return { status: 'ready', page: page.data, statusFilter, cursor } as const;
}
export type DisputeQueueResult = Awaited<ReturnType<typeof readDisputeQueue>>;

export async function readDisputeDetail(input: unknown) {
  const provider = await createVerifiedAdminReader();
  const parsed = adminGetDisputeDetailRequestSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' } as const;

  const { disputeId, section, cursor } = parsed.data;
  const result = await provider.rpc('admin_get_dispute_detail', {
    p_dispute_id: disputeId,
    p_section: section ?? 'history',
    p_cursor: cursor ?? null,
  });
  if (result.error?.code === '42501') redirect('/login?reason=expired');
  if (result.error?.code === 'PT404') notFound();
  if (result.error?.code === 'PT422') return { status: 'invalid' } as const;
  if (result.error) return { status: 'unavailable' } as const;

  const detail = adminGetDisputeDetailResponseSchema.safeParse(result.data);
  if (!detail.success) return { status: 'unavailable' } as const;
  const context = await readResolutionContext(provider, disputeId);
  const resolution = context && {
    disputeStatus: context.disputeStatus,
    preview: context.preview,
    operation: context.operation,
  };
  return { status: 'ready', detail: detail.data, cursor, resolution } as const;
}
