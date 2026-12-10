import 'server-only';

import {
  adminCategoryDetailQuery,
  adminCategoryDetailSchema,
  adminCategoryListQuery,
  adminCategoryListSchema,
} from '@quicktrimr/validation';
import { notFound, redirect } from 'next/navigation';

import { createVerifiedAdminReader } from '@/lib/auth/read-provider';

type Query = Record<string, string | string[] | undefined>;

export function checkCategorySession(response: {
  status: number;
  error: { code: string } | null;
}) {
  if (response.status === 401 || response.error?.code === '42501')
    redirect('/login?reason=expired');
}

export async function readCategories(query: Query) {
  const provider = await createVerifiedAdminReader();
  const input = adminCategoryListQuery.safeParse(query);
  if (!input.success) return null;
  const { status = 'current', after } = input.data;
  const response = await provider.rpc('admin_list_service_categories', {
    p_archived: status === 'archived',
    p_after: after ?? null,
  });
  checkCategorySession(response);
  const parsed = adminCategoryListSchema.safeParse(response.data);
  return !response.error && parsed.success
    ? { ...parsed.data, status, after }
    : null;
}

export async function readCategory(id: string, query: Query) {
  const provider = await createVerifiedAdminReader();
  const input = adminCategoryDetailQuery.safeParse({ ...query, id });
  if (!input.success) return null;
  const response = await provider.rpc('admin_get_service_category', {
    p_id: id,
    p_after: input.data.after ?? null,
  });
  checkCategorySession(response);
  if (response.error?.code === 'PT404') notFound();
  const parsed = adminCategoryDetailSchema.safeParse(response.data);
  return !response.error && parsed.success ? parsed.data : null;
}
