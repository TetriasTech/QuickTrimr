import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';
import { createAdminFinancialWorkflow } from '../_shared/stripe/admin-financial-handler.ts';
import { createAdminRefundProvider } from '../_shared/stripe/admin-refund.ts';

Deno.serve(
  createAdminFinancialWorkflow({
    ...supabaseRuntimeConfig((name) => Deno.env.get(name)),
    provider: createAdminRefundProvider(
      Deno.env.get('STRIPE_SECRET_KEY') ?? '',
      Deno.env.get('STRIPE_CONNECT_SANDBOX_ACCOUNT_ID') ?? '',
    ),
  }).handler('resolution'),
);
