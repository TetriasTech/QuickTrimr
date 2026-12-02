import {
  autoCompleteAfterBarberCompleteTimeoutRequestSchema,
  autoCompleteAfterBarberCompleteTimeoutResponseSchema,
} from '@quicktrimr/validation';

import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';
import { createWorkerRpcHandler } from '../_shared/services/worker-rpc.ts';

Deno.serve(
  createWorkerRpcHandler({
    ...supabaseRuntimeConfig((name) => Deno.env.get(name)),
    rpc: 'auto_complete_after_barber_complete_timeout',
    parameter: 'p_booking_id',
    inputSchema: autoCompleteAfterBarberCompleteTimeoutRequestSchema,
    responseSchema: autoCompleteAfterBarberCompleteTimeoutResponseSchema,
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
