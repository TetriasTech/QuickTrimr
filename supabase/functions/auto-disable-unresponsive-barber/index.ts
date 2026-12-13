import { createAvailabilityWorkerHandler } from '../_shared/availability/worker-handler.ts';
import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';
serveLogged(
  Deno,
  'auto-disable-unresponsive-barber',
  createAvailabilityWorkerHandler(
    supabaseRuntimeConfig((name) => Deno.env.get(name)),
  ),
);
