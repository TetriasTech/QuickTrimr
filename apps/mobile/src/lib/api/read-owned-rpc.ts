import type { SupabaseClient } from '@supabase/supabase-js';

export async function requireOwnedSession(
  supabase: SupabaseClient,
  userId: string,
  signal?: AbortSignal,
) {
  const { data, error } = await supabase.auth.getSession();
  if (error || data.session?.user.id !== userId || signal?.aborted)
    throw new Error('Session changed.');
  return data.session;
}

export async function readOwnedRpc(
  supabase: SupabaseClient,
  userId: string,
  functionName: string,
  params: Record<string, unknown>,
  signal?: AbortSignal,
) {
  const { access_token: token } = await requireOwnedSession(
    supabase,
    userId,
    signal,
  );
  const request = supabase
    .rpc(functionName, params)
    .setHeader('Authorization', `Bearer ${token}`);
  const result = await (signal ? request.abortSignal(signal) : request);
  await requireOwnedSession(supabase, userId, signal);
  return result;
}
