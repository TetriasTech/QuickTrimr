import { serveLogged } from '../_shared/logging/context.ts';
import { createBookingRequestHandler } from '../_shared/requests/handler.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';
serveLogged(
  Deno,
  'create-booking-request',
  createBookingRequestHandler(
    supabaseRuntimeConfig((name) => Deno.env.get(name)),
  ),
);
