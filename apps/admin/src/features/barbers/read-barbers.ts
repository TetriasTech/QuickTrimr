import 'server-only';
import {
  adminListBarbersRequestSchema,
  adminListBarbersResponseSchema,
  adminReadBarberDetailRequestSchema,
  adminReadBarberDetailResponseSchema,
} from '@quicktrimr/validation';
import { notFound, redirect } from 'next/navigation';

import { createVerifiedAdminReader } from '@/lib/auth/read-provider';

export async function readBarberDirectory(input: unknown) {
  const provider = await createVerifiedAdminReader();
  const parsed = adminListBarbersRequestSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' } as const;

  const { search, verification, reliability, afterAt, afterId } = parsed.data;
  const result = await provider.rpc('admin_list_barbers', {
    p_search: search ?? '',
    p_verification: verification ?? null,
    p_reliability: reliability ?? null,
    p_after_at: afterAt ?? null,
    p_after_id: afterId ?? null,
  });
  if (result.error?.code === '42501') redirect('/login?reason=expired');
  if (result.error?.code === 'PT422') return { status: 'invalid' } as const;
  if (result.error) return { status: 'unavailable' } as const;

  const page = adminListBarbersResponseSchema.safeParse(result.data);
  if (!page.success) return { status: 'unavailable' } as const;
  return {
    status: 'ready',
    page: page.data,
    filters: { search, verification, reliability },
    afterId,
  } as const;
}
export type BarberDirectoryResult = Awaited<
  ReturnType<typeof readBarberDirectory>
>;

export async function readBarberDetail(input: unknown) {
  const provider = await createVerifiedAdminReader();
  const parsed = adminReadBarberDetailRequestSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' } as const;

  const { barberId, section, afterAt, afterId } = parsed.data;
  const result = await provider.rpc('admin_read_barber_detail', {
    p_barber_id: barberId,
    p_section: section ?? 'services',
    p_after_at: afterAt ?? null,
    p_after_id: afterId ?? null,
  });
  if (result.error?.code === '42501') redirect('/login?reason=expired');
  if (result.error?.code === 'PT404') notFound();
  if (result.error?.code === 'PT422') return { status: 'invalid' } as const;
  if (result.error) return { status: 'unavailable' } as const;

  const detail = adminReadBarberDetailResponseSchema.safeParse(result.data);
  if (!detail.success) return { status: 'unavailable' } as const;
  return { status: 'ready', detail: detail.data, afterId } as const;
}
