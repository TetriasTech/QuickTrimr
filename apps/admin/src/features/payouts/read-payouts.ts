import 'server-only';

import {
  adminPayoutAttentionFilters,
  adminPayoutAttentionSchema,
  adminPayoutBatchFilters,
  adminPayoutBatchListSchema,
  adminPayoutDetailQuery,
  adminPayoutDetailSchema,
} from '@quicktrimr/validation';
import { notFound, redirect } from 'next/navigation';

import { createVerifiedAdminReader } from '@/lib/auth/read-provider';

import type { AdminPayoutDetail } from '@quicktrimr/validation';

export type PayoutSearch = Record<string, string | string[] | undefined>;

function checkSession(response: {
  status: number;
  error: { code: string } | null;
}) {
  if (response.status === 401 || response.error?.code === '42501')
    redirect('/login?reason=expired');
}

export async function readPayoutBatches(raw: PayoutSearch) {
  const provider = await createVerifiedAdminReader();
  const input = adminPayoutBatchFilters.safeParse(
    Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== '')),
  );
  if (!input.success) return { status: 'invalid' } as const;
  const { from, to, cursor, status } = input.data;
  const response = await provider.rpc('admin_list_payout_batches', {
    p_status: status ?? null,
    p_from: from ?? null,
    p_to: to ?? null,
    p_cursor: cursor ?? null,
  });
  checkSession(response);
  if (response.error?.code === 'PT422') return { status: 'invalid' } as const;
  const parsed = adminPayoutBatchListSchema.safeParse(response.data);
  return parsed.success && !response.error
    ? ({ status: 'ready', data: parsed.data } as const)
    : ({ status: 'unavailable' } as const);
}

export async function readPayoutAttention(raw: PayoutSearch) {
  const provider = await createVerifiedAdminReader();
  const input = adminPayoutAttentionFilters.safeParse(raw);
  if (!input.success) return { status: 'invalid' } as const;
  const response = await provider.rpc('admin_list_payout_attention', {
    p_items: input.data.items ?? null,
    p_holds: input.data.holds ?? null,
  });
  checkSession(response);
  if (response.error?.code === 'PT422') return { status: 'invalid' } as const;
  const parsed = adminPayoutAttentionSchema.safeParse(response.data);
  return parsed.success && !response.error
    ? ({ status: 'ready', data: parsed.data } as const)
    : ({ status: 'unavailable' } as const);
}

export async function readPayoutRecord(
  kind: AdminPayoutDetail['kind'],
  reference: string,
  raw: PayoutSearch,
) {
  const provider = await createVerifiedAdminReader();
  const input = adminPayoutDetailQuery.safeParse({ ...raw, reference });
  if (!input.success) return { status: 'invalid' } as const;
  const response = await provider.rpc('admin_get_payout_record', {
    p_kind: kind,
    p_reference: reference,
    p_section: input.data.section ?? (kind === 'batch' ? 'items' : 'earnings'),
    p_cursor: input.data.cursor ?? null,
  });
  checkSession(response);
  if (response.error?.code === 'PT404') notFound();
  if (response.error?.code === 'PT422') return { status: 'invalid' } as const;
  const parsed = adminPayoutDetailSchema.safeParse(response.data);
  return parsed.success && !response.error && parsed.data.kind === kind
    ? ({ status: 'ready', data: parsed.data } as const)
    : ({ status: 'unavailable' } as const);
}

export type PayoutBatchResult = Awaited<ReturnType<typeof readPayoutBatches>>;
export type PayoutAttentionResult = Awaited<
  ReturnType<typeof readPayoutAttention>
>;
export type PayoutDetailResult = Awaited<ReturnType<typeof readPayoutRecord>>;
