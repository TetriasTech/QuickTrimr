import {
  sendFinalCompletionPromptRequestSchema,
  sendFinalCompletionPromptResponseSchema,
} from '@quicktrimr/validation';

import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';
import { createWorkerRpcHandler } from '../_shared/services/worker-rpc.ts';

serveLogged(
  Deno,
  'send-final-completion-prompt',
  createWorkerRpcHandler({
    ...supabaseRuntimeConfig((name) => Deno.env.get(name)),
    rpc: 'send_final_completion_prompt',
    parameter: 'p_booking_id',
    inputSchema: sendFinalCompletionPromptRequestSchema,
    responseSchema: sendFinalCompletionPromptResponseSchema,
    readParameter: (input) => input.bookingId,
    conflicts: [
      'completion_timing_unavailable',
      'completion_payment_unavailable',
      'invalid_status_transition',
      'dispute_open',
    ],
    failureEvent: 'booking_auto_completion_worker_request_failed',
  }),
);
