import { createDiscoveryHandler } from '../_shared/discovery/handler.ts';
import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';
serveLogged(
  Deno,
  'search-available-now-barbers',
  createDiscoveryHandler({
    ...supabaseRuntimeConfig((name) => Deno.env.get(name)),
    cursorKey: Deno.env.get('DISCOVERY_CURSOR_KEY') ?? '',
  }),
);
