import {
  markOnTheWayRequestSchema,
  markOnTheWayResponseSchema,
} from '@quicktrimr/validation';
import { z } from 'zod';

import { json } from '../_shared/responses/json.mts';

const rpcEndpoint = new URL(
  '/rest/v1/rpc/mark_booking_on_the_way',
  Deno.env.get('SUPABASE_URL'),
);
const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
if (!anonKey)
  throw new Error('Missing Edge runtime variable SUPABASE_ANON_KEY.');

const rpcFailure = z.object({ message: z.string() });

Deno.serve(async (request) => {
  if (request.method !== 'POST')
    return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
  const authorization = request.headers.get('authorization');
  if (!authorization || !/^Bearer [^\s,]+$/i.test(authorization))
    return json({ error: 'unauthenticated' }, 401);

  const parsed = markOnTheWayRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      if (issue.path[0] === 'bookingId') fields.bookingId = issue.message;
      else fields._request = 'Send an object with the booking ID only.';
    }
    return json({ error: 'validation_failed', fields }, 422);
  }

  try {
    // PostgREST verifies the forwarded JWT. The RPC resolves stored role and ownership.
    const response = await fetch(rpcEndpoint, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        authorization,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ p_booking_id: parsed.data.bookingId }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401) return json({ error: 'unauthenticated' }, 401);
    if (response.status === 403) return json({ error: 'forbidden' }, 403);
    const raw: unknown = await response.json();
    if (response.ok) return json(markOnTheWayResponseSchema.parse(raw), 200);
    const { message } = rpcFailure.parse(raw);
    if (response.status === 404 && message === 'booking_not_found')
      return json({ error: message }, 404);
    if (
      response.status === 409 &&
      (message === 'invalid_status_transition' ||
        message === 'already_on_the_way')
    )
      return json({ error: message }, 409);
    throw new Error('mark_on_the_way_rpc_failed');
  } catch {
    console.error('booking.mark_on_the_way_internal_error');
    return json({ error: 'internal_error' }, 500);
  }
});
