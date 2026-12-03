import { reviewHandler } from '../_shared/bookings/review-handler.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

Deno.serve(
  reviewHandler(
    'read-client-bookings',
    supabaseRuntimeConfig((name) => Deno.env.get(name)),
  ),
);
