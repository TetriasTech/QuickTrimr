import { serveLogged } from '../_shared/logging/context.ts';
import { createEarningHandler } from '../_shared/services/earning-handlers.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

serveLogged(
  Deno,
  'create-barber-earning',
  createEarningHandler(supabaseRuntimeConfig((name) => Deno.env.get(name))),
);
