import { serveLogged } from '../_shared/logging/context.ts';
import {
  createReliabilityAdminHandler,
  supabaseRuntimeConfig,
} from '../admin-update-reliability-state/handler.ts';

// RULE-ADMIN-BARBER-STATUS-ALIAS. Both routes run the same audited operation.
serveLogged(
  Deno,
  'admin-update-barber-status',
  createReliabilityAdminHandler(
    supabaseRuntimeConfig((name) => Deno.env.get(name)),
  ),
);
