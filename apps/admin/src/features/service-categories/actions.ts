'use server';

import {
  adminCategoryImpactSchema,
  archiveServiceCategoryRequestSchema,
  archiveServiceCategoryResponseSchema,
  createServiceCategoryRequestSchema,
  createServiceCategoryResponseSchema,
  errorResponseSchema,
  updateServiceCategoryRequestSchema,
} from '@quicktrimr/validation';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { createVerifiedAdminReader } from '@/lib/auth/read-provider';

import { checkCategorySession } from './read-categories';

type Mode = 'create' | 'update' | 'archive';
export type CategoryActionError = {
  error: string;
  fields?: Record<string, string> | undefined;
};

function inputError(error: {
  issues: readonly { path: readonly PropertyKey[]; message: string }[];
}) {
  return {
    error: 'validation_failed',
    fields: Object.fromEntries(
      error.issues.map((issue) => [
        String(issue.path[0] ?? '_request'),
        issue.message,
      ]),
    ),
  };
}

export async function previewCategory(id: unknown, bounds?: unknown) {
  const provider = await createVerifiedAdminReader();
  const record = archiveServiceCategoryRequestSchema.safeParse({ id });
  if (!record.success) return inputError(record.error);
  const update =
    bounds === undefined
      ? null
      : updateServiceCategoryRequestSchema.safeParse(bounds);
  if (update && (!update.success || update.data.id !== record.data.id))
    return update.success
      ? { error: 'validation_failed' }
      : inputError(update.error);
  const response = await provider.rpc('admin_service_category_impact', {
    p_id: record.data.id,
    p_min_cents: update?.data.minPriceCents ?? null,
    p_max_cents: update?.data.maxPriceCents ?? null,
  });
  checkCategorySession(response);
  const parsed = adminCategoryImpactSchema.safeParse(response.data);
  return !response.error && parsed.success
    ? parsed.data
    : { error: 'preview_unavailable' };
}

export async function writeCategory(
  mode: Mode,
  input: unknown,
): Promise<CategoryActionError | { id: string }> {
  const provider = await createVerifiedAdminReader();
  if (mode !== 'create' && mode !== 'update' && mode !== 'archive')
    return { error: 'validation_failed' };

  if (
    mode === 'update' &&
    input !== null &&
    typeof input === 'object' &&
    'slug' in input
  )
    return { error: 'slug_immutable' };

  const schema =
    mode === 'create'
      ? createServiceCategoryRequestSchema
      : mode === 'update'
        ? updateServiceCategoryRequestSchema
        : archiveServiceCategoryRequestSchema;
  const parsed = schema.safeParse(input);
  if (!parsed.success) return inputError(parsed.error);
  const response = await provider.functions.invoke<unknown>(
    `${mode}-service-category`,
    { body: parsed.data },
  );
  if (response.error instanceof FunctionsHttpError) {
    const http = response.error.context as Response;
    if (http.status === 401 || http.status === 403)
      redirect('/login?reason=expired');
    const parsedError = errorResponseSchema.safeParse(
      await http.json().catch(() => null),
    );
    if (parsedError.success) return parsedError.data;
  }
  const responseSchema =
    mode === 'archive'
      ? archiveServiceCategoryResponseSchema
      : createServiceCategoryResponseSchema;
  const result = responseSchema.safeParse(response.data);
  if (response.error || !result.success) return { error: 'save_unavailable' };
  revalidatePath('/service-categories');
  revalidatePath(`/service-categories/${result.data.id}`);
  return { id: result.data.id };
}
