import { CONTRACTS } from '@quicktrimr/validation';
import { z } from 'zod';

import { edgeLog } from '../logging/context.ts';
import { loggedMutationFetch } from '../logging/transport.ts';
import { json } from '../responses/json.mts';

const procedures = {
  'mark-on-the-way': 'mark_booking_on_the_way',
  'mark-arrived': 'mark_booking_arrived',
  'mark-job-complete-by-barber': 'mark_booking_complete_by_barber',
  'confirm-job-complete-by-client': 'confirm_booking_complete_by_client',
  'open-dispute': 'open_booking_dispute',
} as const;
type BookingAction = keyof typeof procedures;
const actionConflicts: Partial<Record<BookingAction, readonly string[]>> = {
  'mark-on-the-way': ['already_on_the_way'],
  'confirm-job-complete-by-client': [
    'already_completed',
    'response_window_closed',
    'dispute_open',
  ],
  'open-dispute': ['dispute_already_open', 'dispute_window_closed'],
};
const rpcFailure = z.object({ message: z.string() });

export function bookingActionHandler(
  action: BookingAction,
  environment: (name: string) => string | undefined,
) {
  const { requestSchema, responseSchema } = CONTRACTS[action];
  const rpcEndpoint = new URL(
    '/rest/v1/rpc/' + procedures[action],
    environment('SUPABASE_URL'),
  );
  const anonKey = environment('SUPABASE_ANON_KEY');
  if (!anonKey)
    throw new Error('Missing Edge runtime variable SUPABASE_ANON_KEY.');

  return async (request: Request) => {
    if (request.method !== 'POST')
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    const authorization = request.headers.get('authorization');
    if (!authorization || !/^Bearer [^\s,]+$/i.test(authorization))
      return json({ error: 'unauthenticated' }, 401);

    const parsed = requestSchema.safeParse(
      await request.json().catch(() => null),
    );
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (typeof field === 'string') fields[field] = issue.message;
        else
          fields._request =
            action === 'open-dispute'
              ? 'Send the booking ID, reason category and description only.'
              : 'Send an object with the booking ID only.';
      }
      return json({ error: 'validation_failed', fields }, 422);
    }

    try {
      // PostgREST verifies the forwarded JWT. The RPC resolves stored role and ownership.
      const response = await loggedMutationFetch(rpcEndpoint, {
        method: 'POST',
        headers: {
          apikey: anonKey,
          authorization,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          p_booking_id: parsed.data.bookingId,
          ...('reasonCategory' in parsed.data && 'description' in parsed.data
            ? {
                p_reason_category: parsed.data.reasonCategory,
                p_description: parsed.data.description,
              }
            : {}),
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 401)
        return json({ error: 'unauthenticated' }, 401);
      if (response.status === 403) return json({ error: 'forbidden' }, 403);
      const raw: unknown = await response.json();
      if (response.ok) return json(responseSchema.parse(raw), 200);
      const { message } = rpcFailure.parse(raw);
      if (response.status === 404 && message === 'booking_not_found')
        return json({ error: message }, 404);
      if (
        response.status === 409 &&
        (message === 'invalid_status_transition' ||
          actionConflicts[action]?.includes(message))
      )
        return json({ error: message }, 409);
      throw new Error('booking_action_rpc_failed');
    } catch {
      edgeLog.error(`booking.${action}_internal_error`);
      return json({ error: 'internal_error' }, 500);
    }
  };
}
