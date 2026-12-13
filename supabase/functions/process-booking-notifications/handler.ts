import { bookingReviewEligibility } from '@quicktrimr/domain';
import {
  bookingStatusSchema,
  disputeStatusSchema,
  postgresUuidSchema,
} from '@quicktrimr/validation';
import { z } from 'zod';

import { edgeLog } from '../_shared/logging/context.ts';
import { loggedFetch } from '../_shared/logging/transport.ts';
import { json } from '../_shared/responses/json.mts';

import { expoPushProvider, pushKind, pushMessage } from './expo.ts';

const reviewSchema = z.object({
  facts: z.object({
    bookingStatus: bookingStatusSchema,
    fullyRefunded: z.boolean(),
    disputeStatus: disputeStatusSchema.nullable(),
    resolvedAt: z.number().nullable(),
    completionReason: z.string().nullable(),
    completedAt: z.number().nullable(),
  }),
  windowDays: z.number().int().positive(),
  serverNow: z.number().int(),
});
const workSchema = z.object({
  messages: z.array(
    z.object({
      id: postgresUuidSchema,
      token: z.string(),
      kind: pushKind,
      expiresAt: z.number().int(),
      review: reviewSchema.nullable(),
    }),
  ),
  receipts: z.array(
    z.object({ id: postgresUuidSchema, ticketId: postgresUuidSchema }),
  ),
  ambiguous: z.number().int().nonnegative(),
});
const nonnegativeCount = z.number().int().nonnegative();
const emptyRun = { claimed: 0, submitted: 0, failed: 0 };

export function bookingPushHandler({
  supabaseUrl,
  serviceRoleKey,
  expoAccessToken,
  fetcher = loggedFetch,
  log = edgeLog,
}: {
  supabaseUrl: string;
  serviceRoleKey: string;
  expoAccessToken?: string | undefined;
  fetcher?: typeof fetch;
  log?: Pick<Console, 'error'>;
}) {
  const expo = expoPushProvider(fetcher, expoAccessToken);
  return async (request: Request) => {
    if (request.method !== 'POST')
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    const authorization = request.headers.get('authorization');
    if (!authorization) return json({ error: 'unauthorized' }, 401);
    if (!/^Bearer [^\s,]+$/i.test(authorization))
      return json({ error: 'forbidden' }, 403);

    const input = z
      .strictObject({})
      .safeParse(await request.json().catch(() => null));
    const denied = Symbol();
    async function rpc(name: string, body: object) {
      const response = await fetcher(
        new URL('/rest/v1/rpc/' + name, supabaseUrl),
        {
          method: 'POST',
          headers: {
            apikey: serviceRoleKey,
            authorization: authorization!,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (response.status === 401 || response.status === 403) throw denied;
      if (!response.ok) throw new Error('Booking push worker RPC failed');
      return response.status === 204 ? null : await response.json();
    }

    let lease: string | null = null;
    let failed = true;
    try {
      lease = postgresUuidSchema.nullable().parse(
        await rpc('start_booking_push_run', {
          p_validate_only: !input.success,
        }),
      );
      if (!input.success)
        return json(
          {
            error: 'validation_failed',
            fields: { _request: 'Expected an empty object' },
          },
          422,
        );
      if (!lease) return json(emptyRun, 200);
      const work = workSchema.parse(
        await rpc('take_booking_push_work', { p_lease: lease }),
      );
      const send = [];
      const skipped = [];
      for (const item of work.messages) {
        const { review } = item;
        const eligible =
          item.kind !== 'review_prompt' ||
          (review !== null &&
            bookingReviewEligibility(
              review.facts,
              review.windowDays,
              review.serverNow,
            ).conflict === null);
        if (eligible && item.expiresAt > Math.floor(Date.now() / 1000))
          send.push({ id: item.id, message: pushMessage(item) });
        else skipped.push({ id: item.id, state: 'skipped' });
      }
      const [submissions, receipts] = await Promise.all([
        expo.send(send),
        expo.receipts(work.receipts),
      ]);
      const results = [...submissions, ...receipts, ...skipped];
      const failures =
        work.ambiguous +
        (results.length
          ? nonnegativeCount.parse(
              await rpc('record_booking_push_results', {
                p_lease: lease,
                p_results: results,
              }),
            )
          : 0);
      if (failures)
        log.error('booking_push_delivery_outcomes_failed', { count: failures });
      failed = failures > 0;
      return json(
        {
          claimed: work.messages.length,
          submitted: submissions.filter(({ state }) => state === 'accepted')
            .length,
          failed: failures,
        },
        200,
      );
    } catch (error) {
      if (error === denied) return json({ error: 'forbidden' }, 403);
      log.error('booking_push_worker_failed');
      return json({ error: 'internal_error' }, 500);
    } finally {
      if (lease) {
        try {
          await rpc('finish_booking_push_run', {
            p_lease: lease,
            p_failed: failed,
          });
        } catch {
          log.error('booking_push_worker_finish_failed');
        }
      }
    }
  };
}
