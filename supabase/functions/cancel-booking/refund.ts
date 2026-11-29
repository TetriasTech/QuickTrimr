import { integerCentsSchema, postgresUuidSchema } from '@quicktrimr/validation';
import { z } from 'zod';

import { createSandboxStripe } from '../_shared/stripe/sandbox.ts';

import type Stripe from 'stripe';

const chargeId = z.string().regex(/^ch_[A-Za-z0-9]+$/);
const refundId = z.string().regex(/^re_[A-Za-z0-9]+$/);
const intentId = z.string().regex(/^pi_[A-Za-z0-9]+$/);

export const refundJob = z.strictObject({
  bookingId: postgresUuidSchema,
  capturedCents: integerCentsSchema.refine((amount) => amount > 0),
  refundCents: integerCentsSchema.refine((amount) => amount > 0),
  chargeId,
  intentId,
  refundId: refundId.nullable(),
});

export const refundBatch = z.strictObject({
  jobs: z.array(refundJob),
  concurrency: z.number().int().positive(),
});

type RefundJob = z.infer<typeof refundJob>;
const providerStatus = z.enum([
  'succeeded',
  'pending',
  'requires_action',
  'failed',
  'canceled',
]);
type RefundFact = { id: string; status: z.infer<typeof providerStatus> };

export function createCancellationRefundProvider(key: string, sandbox: string) {
  const { stripe, verifyPlatform } = createSandboxStripe(key, sandbox);

  function project(job: RefundJob, refund: Stripe.Refund): RefundFact {
    if (
      !refundId.safeParse(refund.id).success ||
      refund.charge !== job.chargeId ||
      refund.payment_intent !== job.intentId ||
      refund.currency !== 'aud' ||
      refund.amount !== job.refundCents ||
      refund.metadata?.quicktrimr_cancellation_id !== job.bookingId
    )
      throw new Error('Unexpected cancellation refund identity.');
    return { id: refund.id, status: providerStatus.parse(refund.status) };
  }
  return async (job: RefundJob) => {
    await verifyPlatform();
    if (job.refundId) {
      const refund = await stripe.refunds.retrieve(job.refundId);
      if (refund.id !== job.refundId)
        throw new Error('Unexpected saved refund.');
      return project(job, refund);
    }

    // Recover the original operation by durable metadata before any creation,
    // including after Stripe's idempotency cache expires.
    const refunds = await stripe.refunds.list({
      charge: job.chargeId,
      limit: 100,
    });
    if (refunds.has_more) throw new Error('Refund history requires review.');
    const matching = refunds.data.filter(
      (refund) => refund.metadata?.quicktrimr_cancellation_id === job.bookingId,
    );
    if (matching.length === 1) return project(job, matching[0]!);
    if (
      matching.length > 1 ||
      refunds.data.some(
        (refund) => refund.status !== 'failed' && refund.status !== 'canceled',
      )
    )
      throw new Error('Charge already has a refund requiring reconciliation.');

    const charge = await stripe.charges.retrieve(job.chargeId);
    if (
      charge.livemode ||
      charge.id !== job.chargeId ||
      charge.currency !== 'aud' ||
      charge.payment_intent !== job.intentId ||
      !charge.paid ||
      !charge.captured ||
      charge.disputed ||
      charge.amount_refunded !== 0 ||
      charge.amount_captured !== job.capturedCents ||
      job.refundCents > job.capturedCents
    )
      throw new Error('Charge is ineligible for the approved refund.');
    const refund = await stripe.refunds.create(
      {
        charge: job.chargeId,
        amount: job.refundCents,
        metadata: { quicktrimr_cancellation_id: job.bookingId },
      },
      { idempotencyKey: 'quicktrimr:cancellation-refund:' + job.bookingId },
    );
    return project(job, refund);
  };
}

export type CancellationRefundProvider = ReturnType<
  typeof createCancellationRefundProvider
>;
