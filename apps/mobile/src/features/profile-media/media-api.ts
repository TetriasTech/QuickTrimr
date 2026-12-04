import { errorResponseSchema } from '@quicktrimr/validation';
import { FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js';

import { EdgeFunctionError } from '@/lib/api/invoke-edge-function';
import { requireOwnedSession } from '@/lib/api/read-owned-rpc';

export async function invokeProfileMedia(
  supabase: SupabaseClient,
  userId: string,
  functionName: string,
  {
    method = 'POST',
    body,
    signal,
  }: {
    method?: 'GET' | 'POST' | 'DELETE';
    body?: NonNullable<
      Parameters<SupabaseClient['functions']['invoke']>[1]
    >['body'];
    signal?: AbortSignal;
  } = {},
) {
  const session = await requireOwnedSession(supabase, userId, signal);
  const { data, error } = await supabase.functions.invoke<unknown>(
    functionName,
    {
      method,
      ...(body === undefined ? {} : { body }),
      ...(signal ? { signal } : {}),
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        ...(body instanceof ArrayBuffer
          ? { 'Content-Type': 'image/jpeg' }
          : {}),
      },
    },
  );
  await requireOwnedSession(supabase, userId, signal);
  if (error instanceof FunctionsHttpError) {
    const response = error.context as Response;
    throw new EdgeFunctionError(
      response.status,
      errorResponseSchema.parse(await response.json()),
    );
  }
  if (error) throw error;
  return data;
}
