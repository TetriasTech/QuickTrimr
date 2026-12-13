import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

import { createPublicBarberProfileHandler } from './handler.ts';
import { createPublicProfileMediaHandler } from './media.ts';

const config = supabaseRuntimeConfig((name) => Deno.env.get(name));
const profile = createPublicBarberProfileHandler(config);
const media = createPublicProfileMediaHandler(config);

serveLogged(Deno, 'get-public-barber-profile', (request) => {
  const path = new URL(request.url).pathname;
  return path.endsWith('/gallery') || path.endsWith('/reviews')
    ? media(request)
    : profile(request);
});
