import { reviewHandler } from '../_shared/bookings/review-handler.ts';
import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

serveLogged(
  Deno,
  'update-review-admin-visibility',
  reviewHandler(
    'update-review-admin-visibility',
    supabaseRuntimeConfig((name) => Deno.env.get(name)),
  ),
);
