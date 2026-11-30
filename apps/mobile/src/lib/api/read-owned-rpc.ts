import type { SupabaseClient } from '@supabase/supabase-js';

export async function readOwnedRpc(
  supabase: SupabaseClient,
  userId: string,
  functionName: string,
  params: Record<string, unknown>,
  signal: AbortSignal,
) {
  async function requireSession() {
    const { data, error } = await supabase.auth.getSession();
    if (error || data.session?.user.id !== userId || signal.aborted)
      throw new Error('Session changed.');
    return data.session;
  }

  const { access_token: token } = await requireSession();
  const result = await supabase
    .rpc(functionName, params)
    .setHeader('Authorization', `Bearer ${token}`)
    .abortSignal(signal);
  await requireSession();
  return result;
}
