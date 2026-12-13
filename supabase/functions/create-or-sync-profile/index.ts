import { serveLogged } from '../_shared/logging/context.ts';

import { createProfileSyncHandler } from './handler.ts';

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing Edge runtime variable ${name}.`);
  return value;
}

serveLogged(
  Deno,
  'create-or-sync-profile',
  createProfileSyncHandler({
    supabaseUrl: requiredEnv('SUPABASE_URL'),
    anonKey: requiredEnv('SUPABASE_ANON_KEY'),
    serviceRoleKey: requiredEnv('SUPABASE_SERVICE_ROLE_KEY'),
  }),
);
