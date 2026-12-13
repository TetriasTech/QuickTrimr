import { serveLogged } from '../_shared/logging/context.ts';
import { releaseEarningHandler } from '../_shared/services/earning-handlers.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

serveLogged(
  Deno,
  'release-barber-earning',
  releaseEarningHandler(supabaseRuntimeConfig((name) => Deno.env.get(name))),
);
