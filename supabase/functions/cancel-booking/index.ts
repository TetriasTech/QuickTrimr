import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

import { createCancellationHandler } from './handler.ts';
import { createCancellationRefundProvider } from './refund.ts';

const runtime = supabaseRuntimeConfig((name) => Deno.env.get(name));
Deno.serve(
  createCancellationHandler({
    ...runtime,
    provider: createCancellationRefundProvider(
      Deno.env.get('STRIPE_SECRET_KEY') ?? '',
      Deno.env.get('STRIPE_CONNECT_SANDBOX_ACCOUNT_ID') ?? '',
    ),
  }),
);
