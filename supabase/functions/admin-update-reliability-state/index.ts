import {
  createReliabilityAdminHandler,
  supabaseRuntimeConfig,
} from './handler.ts';

Deno.serve(
  createReliabilityAdminHandler(
    supabaseRuntimeConfig((name) => Deno.env.get(name)),
  ),
);
