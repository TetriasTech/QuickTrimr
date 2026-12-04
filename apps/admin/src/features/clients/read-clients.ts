import 'server-only';
import {
  adminListClientsRequestSchema,
  adminListClientsResponseSchema,
  adminReadClientDetailRequestSchema,
  adminReadClientDetailResponseSchema,
} from '@quicktrimr/validation';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import { createAdminProvider } from '@/lib/auth/provider';
import { requireAdmin } from '@/lib/auth/require-admin';

async function customerReader() {
  await requireAdmin();
  const store = await cookies();
  return createAdminProvider({ getAll: () => store.getAll() });
}

export async function readClientDirectory(input: unknown) {
  const provider = await customerReader();
  const parsed = adminListClientsRequestSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' } as const;

  const { search, setup, afterAt, afterId } = parsed.data;
  const result = await provider.rpc('admin_list_clients', {
    p_search: search ?? '',
    p_setup: setup ?? 'all',
    p_after_at: afterAt ?? null,
    p_after_id: afterId ?? null,
  });
  if (result.error?.code === '42501') redirect('/login?reason=expired');
  if (result.error?.code === 'PT422') return { status: 'invalid' } as const;
  if (result.error) return { status: 'unavailable' } as const;

  const page = adminListClientsResponseSchema.safeParse(result.data);
  if (!page.success) return { status: 'unavailable' } as const;
  return {
    status: 'ready',
    page: page.data,
    filters: { search, setup },
    afterId,
  } as const;
}

export type DirectoryResult = Awaited<ReturnType<typeof readClientDirectory>>;

export async function readClientDetail(input: unknown) {
  const provider = await customerReader();
  const parsed = adminReadClientDetailRequestSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' } as const;

  const { clientId, section, afterAt, afterId } = parsed.data;
  const result = await provider.rpc('admin_read_client_detail', {
    p_client_id: clientId,
    p_section: section ?? 'addresses',
    p_after_at: afterAt ?? null,
    p_after_id: afterId ?? null,
  });
  if (result.error?.code === '42501') redirect('/login?reason=expired');
  if (result.error?.code === 'PT404') notFound();
  if (result.error?.code === 'PT422') return { status: 'invalid' } as const;
  if (result.error) return { status: 'unavailable' } as const;

  const detail = adminReadClientDetailResponseSchema.safeParse(result.data);
  if (!detail.success) return { status: 'unavailable' } as const;
  return { status: 'ready', detail: detail.data, afterId } as const;
}
