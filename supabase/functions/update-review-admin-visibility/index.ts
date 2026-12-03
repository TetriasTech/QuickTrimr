import { reviewHandler } from '../_shared/bookings/review-handler.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

Deno.serve(
  reviewHandler(
    'update-review-admin-visibility',
    supabaseRuntimeConfig((name) => Deno.env.get(name)),
  ),
);
