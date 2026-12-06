import { earningAllocation } from '@quicktrimr/domain';
import {
  integerCentsSchema,
  postgresUuidSchema,
  timestampSchema,
} from '@quicktrimr/validation';
import { z } from 'zod';

import { createSandboxStripe } from './sandbox.ts';

import type Stripe from 'stripe';

const refundId = z.string().regex(/^re_[A-Za-z0-9]+$/);
const statusSchema = z.enum([
  'succeeded',
  'pending',
  'requires_action',
  'failed',
  'canceled',
]);
export const adminRefundJobSchema = z.strictObject({
  operationId: postgresUuidSchema,
  claimId: postgresUuidSchema,
  chargeId: z.string().regex(/^ch_[A-Za-z0-9]+$/),
  intentId: z.string().regex(/^pi_[A-Za-z0-9]+$/),
  refundId: refundId.nullable(),
  failedRefundId: refundId.nullable(),
  refundCents: integerCentsSchema,
  capturedCents: integerCentsSchema,
  refundedBeforeCents: integerCentsSchema,
  originalCommissionCents: integerCentsSchema,
  cancellation: z.boolean(),
  correction: z.boolean(),
  createBefore: timestampSchema,
});
export type AdminRefundJob = z.infer<typeof adminRefundJobSchema>;
const metadataKey = 'quicktrimr_admin_operation_id';

function terminalFailure(refund: Stripe.Refund) {
  return refund.status === 'failed' || refund.status === 'canceled';
}

export function createAdminRefundProvider(key: string, accountId: string) {
  const { stripe, verifyPlatform } = createSandboxStripe(key, accountId);
  return async (job: AdminRefundJob) => {
    await verifyPlatform();

    function checkRefund(refund: Stripe.Refund) {
      if (
        !refundId.safeParse(refund.id).success ||
        refund.charge !== job.chargeId ||
        refund.payment_intent !== job.intentId ||
        refund.currency !== 'aud' ||
        !Number.isSafeInteger(refund.amount) ||
        refund.amount <= 0 ||
        !statusSchema.safeParse(refund.status).success
      )
        throw new Error('Unexpected refund identity.');
    }

    const refunds: Stripe.Refund[] = [];
    const [charge] = await Promise.all([
      stripe.charges.retrieve(job.chargeId, {
        expand: ['balance_transaction'],
      }),
      (async () => {
        for await (const refund of stripe.refunds.list({
          charge: job.chargeId,
          limit: 100,
          expand: ['data.balance_transaction'],
        })) {
          checkRefund(refund);
          refunds.push(refund);
        }
      })(),
    ]);
    const balance = charge.balance_transaction;
    if (
      charge.livemode ||
      charge.id !== job.chargeId ||
      charge.currency !== 'aud' ||
      charge.payment_intent !== job.intentId ||
      !charge.paid ||
      !charge.captured ||
      charge.amount_captured !== job.capturedCents ||
      (balance && typeof balance === 'object' && balance.currency !== 'aud')
    )
      return { review: true } as const;
    if (
      !balance ||
      typeof balance !== 'object' ||
      !Number.isSafeInteger(balance.fee) ||
      balance.fee < 0
    )
      throw new Error('Capture fee evidence unavailable.');

    const matching = refunds.filter(
      (refund) => refund.metadata?.[metadataKey] === job.operationId,
    );
    let current = matching[0];
    if (
      matching.length > 1 ||
      (job.refundId && job.refundId !== current?.id) ||
      (current && current.amount !== job.refundCents)
    )
      return { review: true } as const;

    const settledBefore = refunds
      .filter((refund) => refund.status === 'succeeded')
      .reduce((sum, refund) => sum + refund.amount, 0);
    if (!current) {
      // An unmapped or newly disputed charge cannot authorise a new refund.
      if (
        job.correction ||
        job.refundId ||
        charge.disputed ||
        settledBefore !== job.refundedBeforeCents ||
        charge.amount_refunded !== settledBefore ||
        refunds.some(
          (refund) =>
            refund.status === 'pending' || refund.status === 'requires_action',
        ) ||
        (job.failedRefundId &&
          !refunds.some(
            (refund) =>
              refund.id === job.failedRefundId &&
              terminalFailure(refund) &&
              refund.amount === job.refundCents,
          ))
      )
        return { review: true } as const;

      if (job.refundCents > 0) {
        // Recover by metadata first. Past Stripe's guaranteed idempotency
        // retention, an unresolved approval becomes lookup-only.
        if (Date.now() >= Date.parse(job.createBefore))
          return { review: true } as const;
        try {
          current = await stripe.refunds.create(
            {
              charge: job.chargeId,
              amount: job.refundCents,
              metadata: { [metadataKey]: job.operationId },
              expand: ['balance_transaction'],
            },
            { idempotencyKey: `quicktrimr:admin-refund:${job.operationId}` },
          );
        } catch (error) {
          // A rejected request has no refund object to reconcile. Keep the
          // approval for review, including when Stripe refuses a second
          // attempt against the original card. Transport failures stay due.
          if (
            typeof error === 'object' &&
            error !== null &&
            'type' in error &&
            error.type === 'StripeInvalidRequestError'
          ) {
            return { review: true } as const;
          }
          throw error;
        }
        checkRefund(current);
        if (
          current.amount !== job.refundCents ||
          current.metadata?.[metadataKey] !== job.operationId
        )
          throw new Error('Unexpected created refund identity.');
        refunds.push(current);
      }
    }

    const settled = refunds.filter((refund) => refund.status === 'succeeded');
    const refundedCents = settled.reduce(
      (sum, refund) => sum + refund.amount,
      0,
    );
    // Read fee credits on verified refund balance transactions. A missing
    // transaction on a successful refund is incomplete provider evidence.
    let retainedProcessingFeeCents = balance.fee;
    for (const refund of settled) {
      const transaction = refund.balance_transaction;
      if (
        !transaction ||
        typeof transaction !== 'object' ||
        transaction.currency !== 'aud' ||
        !Number.isSafeInteger(transaction.fee)
      )
        throw new Error('Refund fee evidence unavailable.');
      retainedProcessingFeeCents += Math.min(0, transaction.fee);
    }
    const allocation = earningAllocation({
      grossCents: job.capturedCents,
      originalCommissionCents: job.originalCommissionCents,
      refundedCents,
      retainedProcessingFeeCents,
      cancellation: job.cancellation,
    });
    return {
      status: current ? statusSchema.parse(current.status) : 'succeeded',
      chargeDisputed: charge.disputed,
      refundId: current?.id ?? null,
      refundedCents,
      barberNetCents: allocation.barberNetCents,
      platformRetainedCents: allocation.commissionCents,
      retainedProcessingFeeCents,
      platformAfterProcessingCents: allocation.platformAfterProcessingCents,
    } as const;
  };
}
export type AdminRefundProvider = ReturnType<typeof createAdminRefundProvider>;
