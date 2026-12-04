import { createBarberServiceHandler } from '../_shared/services/barber-service-handler.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

import { createServicePhotoHandler } from './service-photo.ts';

const runtime = supabaseRuntimeConfig((name) => Deno.env.get(name));
const upsert = createBarberServiceHandler({ ...runtime, operation: 'upsert' });
const uploadPhoto = createServicePhotoHandler(runtime);

Deno.serve((request) =>
  new URL(request.url).pathname.split('/').at(-2) === 'photo'
    ? uploadPhoto(request)
    : upsert(request),
);
