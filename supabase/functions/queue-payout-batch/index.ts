import {
  queuePayoutBatchRequestSchema,
  queuePayoutBatchResponseSchema,
} from '@quicktrimr/validation';

import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';
import { createWorkerRpcHandler } from '../_shared/services/worker-rpc.ts';

serveLogged(
  Deno,
  'queue-payout-batch',
  createWorkerRpcHandler({
    ...supabaseRuntimeConfig((name) => Deno.env.get(name)),
    rpc: 'queue_payout_batch',
    parameter: 'p_execute',
    inputSchema: queuePayoutBatchRequestSchema,
    responseSchema: queuePayoutBatchResponseSchema,
    readParameter: () => true,
    failureEvent: 'payout_queue_failed',
    conflicts: ['payout_not_due'],
  }),
);
