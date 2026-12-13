import { reviewHandler } from '../_shared/bookings/review-handler.ts';
import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

serveLogged(
  Deno,
  'read-client-bookings',
  reviewHandler(
    'read-client-bookings',
    supabaseRuntimeConfig((name) => Deno.env.get(name)),
  ),
);
