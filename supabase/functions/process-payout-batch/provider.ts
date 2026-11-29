import { createConnectStatusProvider } from '../_shared/stripe/connect-status.ts';
import { createSandboxStripe } from '../_shared/stripe/sandbox.ts';

import type { PayoutOperation } from '@quicktrimr/domain';
import type Stripe from 'stripe';

export type PayoutJob = {
  itemId: string;
  accountId: string;
  amountCents: number;
};
export type PayoutAttempt = {
  id: string;
  operation: PayoutOperation;
  key: string;
  createdAt: string;
  transferId: string | null;
  payoutId: string | null;
  returnedAt: string | null;
  noEffect: boolean;
};
export type ProviderFact = {
  id: string;
  accountId: string;
  platformId: string;
  amountCents: number;
  status: string;
  estimatedArrival?: string;
  holdingDeadline?: string;
  returnedFunds?: boolean;
  feeTransaction?: string;
  feeCents?: number;
};

export class PayoutProviderRejection extends Error {
  readonly reason: 'awaiting_settlement' | 'account_action_required';

  constructor(reason: 'awaiting_settlement' | 'account_action_required') {
    super(reason);
    this.reason = reason;
  }
}
const currency = 'aud';
// Provider holding limit for AU manual balances (RULE-EARN-07).
const australiaHoldingDays = 90;
const instant = (seconds: number) => new Date(seconds * 1000).toISOString();

function rejectsBeforeCreating(error: unknown): never {
  if (typeof error !== 'object' || error === null) throw error;
  const { code, statusCode } = error as {
    code?: string;
    statusCode?: number;
  };
  if (statusCode === 400 && code === 'balance_insufficient')
    throw new PayoutProviderRejection('awaiting_settlement');
  if (
    statusCode === 400 &&
    (code === 'account_invalid' || code === 'payouts_not_allowed')
  )
    throw new PayoutProviderRejection('account_action_required');
  throw error;
}

export function createPayoutProvider(key: string, platformId: string) {
  const { stripe, verifyPlatform } = createSandboxStripe(key, platformId);
  const accountProvider = createConnectStatusProvider(key, platformId);

  function verifyIdentity(job: PayoutJob) {
    if (job.accountId === platformId)
      throw new Error('Invalid payout account.');
    return verifyPlatform();
  }
  const connected = (job: PayoutJob) => ({ stripeAccount: job.accountId });
  const tags = (job: PayoutJob, attempt: PayoutAttempt) => ({
    quicktrimr_payout_item: job.itemId,
    quicktrimr_payout_attempt: attempt.id,
  });
  function matches(
    metadata: Stripe.Metadata | null,
    job: PayoutJob,
    attempt: PayoutAttempt,
  ) {
    return (
      metadata?.quicktrimr_payout_item === job.itemId &&
      metadata?.quicktrimr_payout_attempt === attempt.id
    );
  }

  async function cost(
    transaction: string | Stripe.BalanceTransaction | null,
    account?: Stripe.RequestOptions,
  ) {
    if (!transaction) return {};
    const fact =
      typeof transaction === 'string'
        ? await stripe.balanceTransactions.retrieve(transaction, {}, account)
        : transaction;
    if (fact.currency !== currency || !Number.isSafeInteger(fact.fee))
      throw new Error('Invalid provider cost.');
    return { feeTransaction: fact.id, feeCents: fact.fee };
  }
  async function transferFact(
    transfer: Stripe.Transfer,
    job: PayoutJob,
    attempt: PayoutAttempt,
  ): Promise<ProviderFact> {
    if (
      typeof transfer.destination !== 'string' ||
      transfer.destination !== job.accountId ||
      transfer.livemode ||
      transfer.currency !== currency ||
      transfer.amount !== job.amountCents ||
      transfer.amount_reversed !== 0 ||
      !matches(transfer.metadata, job, attempt)
    )
      throw new Error('Unexpected transfer identity.');
    return {
      id: transfer.id,
      accountId: job.accountId,
      platformId,
      amountCents: transfer.amount,
      status: 'funded',
      holdingDeadline: instant(transfer.created + australiaHoldingDays * 86400),
      ...(await cost(transfer.balance_transaction)),
    };
  }

  async function bankFact(
    payout: Stripe.Payout,
    job: PayoutJob,
    attempt: PayoutAttempt,
  ): Promise<ProviderFact> {
    if (
      payout.livemode ||
      payout.currency !== currency ||
      payout.amount !== job.amountCents ||
      payout.method !== 'standard' ||
      payout.type !== 'bank_account' ||
      payout.automatic ||
      !matches(payout.metadata, job, attempt)
    )
      throw new Error('Unexpected bank payout identity.');
    const failed = payout.status === 'failed' || payout.status === 'canceled';
    let returnedFunds = false;
    if (failed && typeof payout.failure_balance_transaction === 'string') {
      const returned = await stripe.balanceTransactions.retrieve(
        payout.failure_balance_transaction,
        {},
        connected(job),
      );
      returnedFunds =
        returned.source === payout.id &&
        returned.currency === currency &&
        returned.amount === job.amountCents &&
        returned.status === 'available' &&
        (returned.type === 'payout_failure' ||
          returned.type === 'payout_cancel');
    }
    return {
      id: payout.id,
      accountId: job.accountId,
      platformId,
      amountCents: payout.amount,
      status: payout.status,
      ...(payout.arrival_date && !failed
        ? { estimatedArrival: instant(payout.arrival_date) }
        : {}),
      returnedFunds,
      ...(await cost(payout.balance_transaction, connected(job))),
    };
  }

  return {
    async eligible(job: PayoutJob) {
      await verifyIdentity(job);
      const [status, settings] = await Promise.all([
        accountProvider.read(job.accountId, true, {
          requireStandardBank: true,
        }),
        stripe.balanceSettings.retrieve(undefined, connected(job)),
      ]);
      return (
        status.accountStatus === 'verified' &&
        status.chargesEnabled &&
        status.payoutsEnabled &&
        settings.payments?.payouts?.schedule?.interval === 'manual'
      );
    },
    async settled(job: PayoutJob, operation: PayoutAttempt['operation']) {
      await verifyIdentity(job);
      const balance = await stripe.balance.retrieve(
        {},
        operation === 'bank_payout' ? connected(job) : undefined,
      );
      if (balance.livemode) throw new Error('Unexpected live balance.');
      const aud = balance.available.find(
        (amount) => amount.currency === currency,
      );
      const cents =
        operation === 'bank_payout'
          ? (aud?.source_types?.card ?? 0)
          : (aud?.amount ?? 0);
      return cents >= job.amountCents;
    },
    async create(job: PayoutJob, attempt: PayoutAttempt) {
      await verifyIdentity(job);
      const metadata = tags(job, attempt);
      if (attempt.operation === 'transfer') {
        const transfer = await stripe.transfers
          .create(
            {
              amount: job.amountCents,
              currency,
              destination: job.accountId,
              transfer_group: job.itemId,
              metadata,
            },
            { idempotencyKey: attempt.key },
          )
          .catch(rejectsBeforeCreating);
        return transferFact(transfer, job, attempt);
      }
      const payout = await stripe.payouts
        .create(
          {
            amount: job.amountCents,
            currency,
            method: 'standard',
            source_type: 'card',
            metadata,
          },
          { ...connected(job), idempotencyKey: attempt.key },
        )
        .catch(rejectsBeforeCreating);
      return bankFact(payout, job, attempt);
    },
    async reconcile(job: PayoutJob, attempt: PayoutAttempt) {
      await verifyIdentity(job);
      if (attempt.operation === 'transfer') {
        if (attempt.transferId)
          return transferFact(
            await stripe.transfers.retrieve(attempt.transferId),
            job,
            attempt,
          );
        const transfers = await stripe.transfers.list({
          destination: job.accountId,
          transfer_group: job.itemId,
        });
        const found = transfers.data.filter((value) =>
          matches(value.metadata, job, attempt),
        );
        return found.length === 1 && !transfers.has_more
          ? transferFact(found[0]!, job, attempt)
          : null;
      }
      if (attempt.payoutId)
        return bankFact(
          await stripe.payouts.retrieve(attempt.payoutId, {}, connected(job)),
          job,
          attempt,
        );
      // The payout API has no metadata filter. Missing/ambiguous matches never
      // authorize another create, even when Stripe has pruned the request key.
      const payouts = await stripe.payouts.list(
        {
          created: { gte: Math.floor(Date.parse(attempt.createdAt) / 1000) },
          limit: 100,
        },
        connected(job),
      );
      const found = payouts.data.filter((value) =>
        matches(value.metadata, job, attempt),
      );
      return found.length === 1 && !payouts.has_more
        ? bankFact(found[0]!, job, attempt)
        : null;
    },
  };
}

export type PayoutProvider = ReturnType<typeof createPayoutProvider>;
