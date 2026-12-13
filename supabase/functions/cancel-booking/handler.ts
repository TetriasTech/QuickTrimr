import { bookingCancellationAllocation } from '@quicktrimr/domain';
import {
  barberCancellationPreviewSchema,
  barberCancellationReceiptSchema,
  bookingTypeSchema,
  cancellationRefundStatusSchema,
  cancelBookingReceiptSchema,
  cancelBookingRequestSchema,
  clientCancellationPreviewSchema,
  integerCentsSchema,
  nonNegativeIntegerSchema,
  postgresUuidSchema,
  timestampSchema,
} from '@quicktrimr/validation';
import { z } from 'zod';

import { createSupabaseUserVerifier } from '../_shared/auth/supabase-user.mts';
import { edgeLog } from '../_shared/logging/context.ts';
import { loggedMutationFetch } from '../_shared/logging/transport.ts';
import { json } from '../_shared/responses/json.mts';

import { refundBatch } from './refund.ts';

import type { CancellationRefundProvider, refundJob } from './refund.ts';

const termsSchema = z.strictObject({
  actor: z.enum(['client', 'barber']),
  bookingType: bookingTypeSchema,
  evaluatedAt: timestampSchema,
  evaluatedAtMs: z.number(),
  scheduledAtMs: z.number().nullable(),
  capturedCents: integerCentsSchema.refine((amount) => amount > 0),
  originalCommissionCents: integerCentsSchema,
  retainedProcessingFeeCents: integerCentsSchema.nullable(),
  refundPct: nonNegativeIntegerSchema.max(100),
  lateCancellationHours: nonNegativeIntegerSchema,
});
const workInput = z.strictObject({ bookingId: postgresUuidSchema.optional() });

async function cancellationReviewToken(
  bookingId: string,
  actorId: string,
  allocation: ReturnType<typeof bookingCancellationAllocation>,
) {
  const material = JSON.stringify([
    'client-cancellation',
    bookingId,
    actorId,
    allocation.ruleApplied,
    allocation.capturedCents,
    allocation.refundCents,
    allocation.barberInconvenienceCents,
  ]);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(material),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

export function createCancellationHandler({
  supabaseUrl,
  anonKey,
  serviceRoleKey,
  provider,
  fetcher = loggedMutationFetch,
  log = edgeLog,
}: {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  provider: CancellationRefundProvider;
  fetcher?: typeof fetch;
  log?: Pick<Console, 'error'>;
}) {
  const baseUrl = new URL(supabaseUrl);
  const verifyUser = createSupabaseUserVerifier({ baseUrl, anonKey, fetcher });
  const internalAuth = 'Bearer ' + serviceRoleKey;
  const rpc = (
    name: string,
    body: Record<string, unknown>,
    authorization = internalAuth,
  ) =>
    fetcher(new URL('/rest/v1/rpc/' + name, baseUrl), {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        authorization,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  const claim = (bookingId: string | undefined, authorization: string) =>
    rpc(
      'claim_booking_cancellation_refunds',
      { p_booking_id: bookingId ?? null },
      authorization,
    );

  async function processRefund(job: z.infer<typeof refundJob>) {
    try {
      const refund = await provider(job);
      const saved = await rpc('record_booking_cancellation_refund', {
        p_booking_id: job.bookingId,
        p_intent: job.intentId,
        p_charge: job.chargeId,
        p_refund: refund.id,
        p_provider_status: refund.status,
        p_amount: job.refundCents,
      });
      if (!saved.ok) throw new Error('Refund result unavailable.');
      return cancellationRefundStatusSchema.parse(await saved.json());
    } catch {
      // The worker retains the pending obligation and reconciles before retrying.
      log.error('booking_cancellation.refund_reconciliation_needed');
      return 'pending' as const;
    }
  }

  async function refused(response: Response) {
    if (response.status === 403) return json({ error: 'forbidden' }, 403);
    if (response.status === 409) {
      const failure: unknown = await response.json().catch(() => null);
      const detail = z.object({ message: z.string() }).safeParse(failure);
      return json(
        {
          error:
            detail.data?.message === 'review_changed'
              ? 'review_changed'
              : 'booking_not_cancellable',
        },
        409,
      );
    }
    throw new Error('Cancellation transaction unavailable.');
  }

  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST')
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    const authorization = request.headers.get('authorization');
    try {
      if (new URL(request.url).pathname.endsWith('/cancel-booking/sweep')) {
        if (!authorization) return json({ error: 'unauthorized' }, 401);
        const input = workInput.safeParse(
          await request.json().catch(() => null),
        );
        // Invalid requests still use a no-effect ID to verify the service role.
        const claimId = input.success
          ? input.data.bookingId
          : '00000000-0000-0000-0000-000000000000';
        const batch = await claim(claimId, authorization);
        if ([401, 403].includes(batch.status))
          return json({ error: 'forbidden' }, 403);
        if (!input.success)
          return json(
            {
              error: 'validation_failed',
              fields: { bookingId: 'Use a booking ID or omit it.' },
            },
            422,
          );
        if (!batch.ok) throw new Error('Unable to claim cancellation refunds.');
        const { jobs, concurrency } = refundBatch.parse(await batch.json());
        for (let offset = 0; offset < jobs.length; offset += concurrency)
          await Promise.all(
            jobs.slice(offset, offset + concurrency).map(processRefund),
          );
        return json({ processed: jobs.length }, 200);
      }

      const identity = postgresUuidSchema.safeParse(
        await verifyUser(authorization),
      );
      if (!identity.success) return json({ error: 'unauthenticated' }, 401);
      const input = cancelBookingRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!input.success) {
        const fields: Record<string, string> = {};
        for (const issue of input.error.issues)
          fields[String(issue.path[0] ?? '_request')] ??= issue.message;
        return json({ error: 'validation_failed', fields }, 422);
      }
      const actor = {
        p_actor_id: identity.data,
        p_booking_id: input.data.bookingId,
      };
      const current = await rpc('read_booking_cancellation_terms', actor);
      if (!current.ok) return await refused(current);
      const terms = termsSchema.parse(await current.json());
      const { preview, reviewToken: reviewed } = input.data;
      if (!preview && !reviewed)
        return json(
          {
            error: 'validation_failed',
            fields: {
              reviewToken: 'Review your cancellation before confirming.',
            },
          },
          422,
        );

      let cancellation;
      if (terms.actor === 'barber') {
        const result = await rpc('review_barber_booking_cancellation', {
          ...actor,
          p_review_token: preview ? null : reviewed,
        });
        if (!result.ok) return await refused(result);
        const payload: unknown = await result.json();
        if (preview)
          return json(barberCancellationPreviewSchema.parse(payload), 200, {
            'Cache-Control': 'no-store',
          });
        cancellation = barberCancellationReceiptSchema.parse(payload);
      } else {
        const allocation = bookingCancellationAllocation(terms);
        const reviewToken = await cancellationReviewToken(
          input.data.bookingId,
          identity.data,
          allocation,
        );
        if (preview) {
          return json(
            clientCancellationPreviewSchema.parse({
              bookingId: input.data.bookingId,
              bookingType: terms.bookingType,
              evaluatedAtMs: terms.evaluatedAtMs,
              scheduledAtMs: terms.scheduledAtMs,
              lateCancellationHours: terms.lateCancellationHours,
              refundPct: terms.refundPct,
              capturedCents: terms.capturedCents,
              reviewToken,
            }),
            200,
          );
        }
        if (reviewed !== reviewToken)
          return json({ error: 'review_changed' }, 409);

        const committed = await rpc('record_booking_cancellation', {
          ...actor,
          p_evaluated_at: terms.evaluatedAt,
          p_rule: allocation.ruleApplied,
          p_refund_cents: allocation.refundCents,
          p_inconvenience_cents: allocation.barberInconvenienceCents,
        });
        if (!committed.ok) return await refused(committed);
        cancellation = cancelBookingReceiptSchema.parse(await committed.json());
      }
      try {
        const batch = await claim(input.data.bookingId, internalAuth);
        if (batch.ok) {
          const {
            jobs: [job],
          } = refundBatch.parse(await batch.json());
          if (job)
            return json(
              { ...cancellation, refundStatus: await processRefund(job) },
              200,
            );
        }
      } catch {
        log.error('booking_cancellation.refund_work_queued');
      }
      return json(cancellation, 200);
    } catch {
      log.error('booking_cancellation.internal_error');
      return json({ error: 'internal_error' }, 500);
    }
  };
}
