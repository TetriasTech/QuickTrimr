import { requireOwnedSession } from '@/lib/api/read-owned-rpc';

import {
  ensurePushInstallation,
  readPushInstallation,
} from './push-installation';

import type { SupabaseClient } from '@supabase/supabase-js';

export async function registerPushDevice(
  supabase: SupabaseClient,
  accessToken: string,
  expoPushToken: string,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  const installationId = await ensurePushInstallation();
  if (signal.aborted) return;
  const { error } = await supabase
    .rpc('register_my_push_device', {
      p_installation_id: installationId,
      p_expo_push_token: expoPushToken,
    })
    .setHeader('Authorization', `Bearer ${accessToken}`)
    .abortSignal(signal);
  if (error) throw new Error('Could not register notifications.');
}

export async function signOutPushDevice(supabase: SupabaseClient) {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error('Could not check your session.');
  const session = data.session;
  if (session) {
    const installationId = await readPushInstallation();
    if (installationId) {
      const result = await supabase
        .rpc('revoke_my_push_device', { p_installation_id: installationId })
        .setHeader('Authorization', `Bearer ${session.access_token}`);
      if (result.error) throw new Error('Could not revoke notifications.');
    }
    await requireOwnedSession(supabase, session.user.id);
  }
  const signedOut = await supabase.auth.signOut({ scope: 'local' });
  if (signedOut.error) throw new Error('Could not sign out.');
}
