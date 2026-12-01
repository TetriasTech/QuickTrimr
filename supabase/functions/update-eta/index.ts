import { freshEtaHandler } from '../_shared/bookings/fresh-eta-handler.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

Deno.serve(
  freshEtaHandler({
    ...supabaseRuntimeConfig((name) => Deno.env.get(name)),
    googleKey: Deno.env.get('GOOGLE_MAPS_SERVER_API_KEY'),
  }),
);
