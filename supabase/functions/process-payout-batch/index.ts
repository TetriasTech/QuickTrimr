import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

import { payoutHandler } from './handler.ts';
import { createPayoutProvider } from './provider.ts';

serveLogged(
  Deno,
  'process-payout-batch',
  payoutHandler({
    ...supabaseRuntimeConfig((name) => Deno.env.get(name)),
    provider: createPayoutProvider(
      Deno.env.get('STRIPE_SECRET_KEY') ?? '',
      Deno.env.get('STRIPE_CONNECT_SANDBOX_ACCOUNT_ID') ?? '',
    ),
  }),
);
