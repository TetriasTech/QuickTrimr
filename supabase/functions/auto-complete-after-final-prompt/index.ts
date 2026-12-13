import {
  autoCompleteAfterFinalPromptRequestSchema,
  autoCompleteAfterFinalPromptResponseSchema,
} from '@quicktrimr/validation';

import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';
import { createWorkerRpcHandler } from '../_shared/services/worker-rpc.ts';

serveLogged(
  Deno,
  'auto-complete-after-final-prompt',
  createWorkerRpcHandler({
    ...supabaseRuntimeConfig((name) => Deno.env.get(name)),
    rpc: 'auto_complete_after_final_prompt',
    parameter: 'p_booking_id',
    inputSchema: autoCompleteAfterFinalPromptRequestSchema,
    responseSchema: autoCompleteAfterFinalPromptResponseSchema,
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
