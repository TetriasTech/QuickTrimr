import { createDiscoveryFiltersHandler } from '../_shared/discovery/filters.ts';
import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';
serveLogged(
  Deno,
  'get-discovery-filters',
  createDiscoveryFiltersHandler(
    supabaseRuntimeConfig((name) => Deno.env.get(name)),
  ),
);
