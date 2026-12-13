import { serveLogged } from '../_shared/logging/context.ts';

import {
  createReliabilityAdminHandler,
  supabaseRuntimeConfig,
} from './handler.ts';

serveLogged(
  Deno,
  'admin-update-reliability-state',
  createReliabilityAdminHandler(
    supabaseRuntimeConfig((name) => Deno.env.get(name)),
  ),
);
