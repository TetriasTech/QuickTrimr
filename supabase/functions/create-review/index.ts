import { reviewHandler } from '../_shared/bookings/review-handler.ts';
import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

import { createReviewMedia } from './media.ts';

const config = supabaseRuntimeConfig((name) => Deno.env.get(name));
const media = createReviewMedia(config);
const submit = reviewHandler('create-review', config, media);

serveLogged(Deno, 'create-review', (request) =>
  new URL(request.url).pathname.endsWith('/author')
    ? media.updateAuthor(request)
    : submit(request),
);
