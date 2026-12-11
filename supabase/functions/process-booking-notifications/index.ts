import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

import { bookingPushHandler } from './handler.ts';

Deno.serve(
  bookingPushHandler({
    ...supabaseRuntimeConfig((name) => Deno.env.get(name)),
    expoAccessToken: Deno.env.get('QUICKTRIMR_EXPO_PUSH_ACCESS_TOKEN'),
  }),
);
