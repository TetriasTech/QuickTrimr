import { serveLogged } from '../_shared/logging/context.ts';
import { createBarberServiceHandler } from '../_shared/services/barber-service-handler.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';
serveLogged(
  Deno,
  'archive-barber-service',
  createBarberServiceHandler({
    ...supabaseRuntimeConfig((name) => Deno.env.get(name)),
    operation: 'archive',
  }),
);
