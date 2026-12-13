import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

import { bookingPushHandler } from './handler.ts';

serveLogged(
  Deno,
  'process-booking-notifications',
  bookingPushHandler({
    ...supabaseRuntimeConfig((name) => Deno.env.get(name)),
    expoAccessToken: Deno.env.get('QUICKTRIMR_EXPO_PUSH_ACCESS_TOKEN'),
  }),
);
