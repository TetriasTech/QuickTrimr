import { createAvailableNowHandler } from '../_shared/availability/handler.ts';
import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';
serveLogged(
  Deno,
  'update-available-now-session',
  createAvailableNowHandler({
    ...supabaseRuntimeConfig((name) => Deno.env.get(name)),
    operation: 'update',
  }),
);
