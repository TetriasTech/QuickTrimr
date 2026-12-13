import { serveLogged } from '../_shared/logging/context.ts';
import { createBarberServiceHandler } from '../_shared/services/barber-service-handler.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

import { createGalleryHandler } from './gallery.ts';
import { createServicePhotoHandler } from './service-photo.ts';

const runtime = supabaseRuntimeConfig((name) => Deno.env.get(name));
const upsert = createBarberServiceHandler({ ...runtime, operation: 'upsert' });
const uploadPhoto = createServicePhotoHandler(runtime);

const gallery = createGalleryHandler(runtime);

serveLogged(Deno, 'upsert-barber-service', (request) => {
  const segments = new URL(request.url).pathname.split('/');
  if (segments.at(-1) === 'gallery' || segments.at(-2) === 'gallery')
    return gallery(request);
  return segments.at(-2) === 'photo' ? uploadPhoto(request) : upsert(request);
});
