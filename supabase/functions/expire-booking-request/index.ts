import {
  expireBookingRequestRequestSchema,
  expireBookingRequestResponseSchema,
} from '@quicktrimr/validation';

import { serveLogged } from '../_shared/logging/context.ts';
import { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';
import { createWorkerRpcHandler } from '../_shared/services/worker-rpc.ts';

serveLogged(
  Deno,
  'expire-booking-request',
  createWorkerRpcHandler({
    ...supabaseRuntimeConfig((name) => Deno.env.get(name)),
    rpc: 'expire_booking_request',
    parameter: 'p_request_id',
    inputSchema: expireBookingRequestRequestSchema,
    responseSchema: expireBookingRequestResponseSchema,
    readParameter: (input) => input.requestId,
    failureEvent: 'booking_request_expiry_worker_request_failed',
  }),
);
