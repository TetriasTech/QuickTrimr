import { nextPayoutStep } from '@quicktrimr/domain';
import {
  payoutStatusSchema,
  postgresUuidSchema,
  processPayoutBatchRequestSchema,
  processPayoutBatchResponseSchema,
} from '@quicktrimr/validation';
import { z } from 'zod';

import { edgeLog } from '../_shared/logging/context.ts';
import { loggedFetch } from '../_shared/logging/transport.ts';
import { json } from '../_shared/responses/json.mts';

import { PayoutProviderRejection } from './provider.ts';

import type { PayoutAttempt, PayoutJob, PayoutProvider } from './provider.ts';

const job = z.strictObject({
  itemId: postgresUuidSchema,
  accountId: z.string().regex(/^acct_[A-Za-z0-9]+$/),
  amountCents: z.number().int().positive(),
});
const claimSchema = z.strictObject({
  lease: postgresUuidSchema.nullable(),
  items: z.array(job),
  concurrency: z.number().int().positive(),
});
const attemptSchema = z.strictObject({
  id: postgresUuidSchema,
  operation: z.enum(['transfer', 'bank_payout']),
  key: z.string().min(1),
  createdAt: z.iso.datetime({ offset: true }),
  transferId: z.string().nullable(),
  payoutId: z.string().nullable(),
  returnedAt: z.iso.datetime({ offset: true }).nullable(),
  noEffect: z.boolean(),
});
const snapshotSchema = job.omit({ itemId: true }).extend({
  status: payoutStatusSchema,
  eligible: z.boolean(),
  accountEligible: z.boolean(),
  attempts: z.array(attemptSchema),
});

class RpcFailure extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super('Payout worker RPC failed.');
    this.status = status;
    this.code = code;
  }
}

export function payoutHandler({
  supabaseUrl,
  serviceRoleKey,
  provider,
  fetcher = loggedFetch,
  log = edgeLog,
}: {
  supabaseUrl: string;
  serviceRoleKey: string;
  provider: PayoutProvider;
  fetcher?: typeof fetch;
  log?: Pick<Console, 'error'>;
}) {
  return async (request: Request) => {
    if (request.method !== 'POST')
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    const authorization = request.headers.get('authorization');
    if (!authorization) return json({ error: 'unauthorized' }, 401);
    if (!/^Bearer [^\s,]+$/i.test(authorization))
      return json({ error: 'forbidden' }, 403);
    const sweep = new URL(request.url).pathname.endsWith('/sweep');
    const payload: unknown = await request.json().catch(() => null);
    const input = (
      sweep ? z.strictObject({}) : processPayoutBatchRequestSchema
    ).safeParse(payload);
    const batchId =
      input.success && 'batchId' in input.data ? input.data.batchId : null;

    async function rpc(name: string, body: object): Promise<unknown> {
      const result = await fetcher(
        new URL('/rest/v1/rpc/' + name, supabaseUrl),
        {
          method: 'POST',
          headers: {
            apikey: serviceRoleKey,
            authorization: authorization!,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10_000),
          redirect: 'error',
        },
      );
      const data = (await result.json().catch(() => null)) as {
        message?: string;
      } | null;
      if (!result.ok) throw new RpcFailure(result.status, data?.message ?? '');
      return data;
    }

    async function runItem(lease: string, queued: PayoutJob) {
      const base = { p_lease: lease, p_item: queued.itemId };
      const read = async () =>
        snapshotSchema.parse(await rpc('payout_work_snapshot', base));
      const defer = (reason: string, attempt?: PayoutAttempt) =>
        rpc('defer_payout_work', {
          ...base,
          p_reason: reason,
          p_attempt: attempt?.id ?? null,
        });
      const record = (
        attempt: PayoutAttempt,
        fact: Awaited<ReturnType<PayoutProvider['create']>>,
      ) =>
        rpc('record_payout_provider_fact', {
          ...base,
          p_attempt: attempt.id,
          p_fact: fact,
        });

      let snapshot = await read();
      let step = nextPayoutStep(snapshot.attempts);
      if (step.kind === 'reconcile') {
        const attempt = step.attempt;
        const fact = await provider.reconcile(queued, attempt);
        if (!fact) {
          await defer('provider_outcome_unknown');
          return;
        }
        await record(attempt, fact);
        // A recovered bank payout already exists, or just returned funds.
        // Its next processing date is decided by the recorded outcome.
        if (attempt.operation === 'bank_payout') return;
        snapshot = await read();
        step = nextPayoutStep(snapshot.attempts);
        if (step.kind === 'reconcile') return;
      }

      if (!snapshot.eligible) {
        await defer('financial_review');
        return;
      }
      if (!snapshot.accountEligible || !(await provider.eligible(queued))) {
        await defer('account_action_required');
        return;
      }
      const { operation } = step;
      if (!(await provider.settled(queued, operation))) {
        await defer('awaiting_settlement');
        return;
      }
      const attempt = attemptSchema.parse(
        await rpc('reserve_payout_attempt', {
          ...base,
          p_operation: operation,
        }),
      );
      try {
        const fact = await provider.create(queued, attempt);
        await record(attempt, fact);
      } catch (cause) {
        if (cause instanceof PayoutProviderRejection) {
          await defer(cause.reason, attempt);
          return;
        }
        // Keep the same committed attempt. Reconciliation uses the provider
        // reference/metadata and never treats an absent lookup as a new attempt.
        await defer('provider_outcome_unknown');
        log.error('payout_attempt_reconciliation_required');
      }
    }

    try {
      const raw = await rpc('claim_payout_work', {
        p_batch_id: batchId,
        p_execute: input.success ? true : null,
      });
      if (!input.success) {
        const fields = Object.fromEntries(
          input.error.issues.map((issue) => [
            String(issue.path[0] ?? '_request'),
            issue.code === 'unrecognized_keys'
              ? 'Unexpected fields.'
              : issue.message,
          ]),
        );
        return json({ error: 'validation_failed', fields }, 422);
      }
      const claim = claimSchema.parse(raw);
      let failures = 0;
      if (claim.lease) {
        const lease = claim.lease;
        try {
          for (
            let index = 0;
            index < claim.items.length;
            index += claim.concurrency
          ) {
            const outcomes = await Promise.allSettled(
              claim.items
                .slice(index, index + claim.concurrency)
                .map((item) => runItem(lease, item)),
            );
            failures += outcomes.filter(
              (outcome) => outcome.status === 'rejected',
            ).length;
          }
        } finally {
          await rpc('finish_payout_work', {
            p_lease: lease,
            p_failures: failures,
          });
        }
      }
      if (failures) log.error('payout_worker_items_failed');
      if (!sweep)
        return json(
          processPayoutBatchResponseSchema.parse(
            await rpc('read_payout_batch_result', { p_batch_id: batchId }),
          ),
          200,
        );
      return json({ processed: claim.items.length - failures, failures }, 200);
    } catch (cause) {
      if (cause instanceof RpcFailure) {
        if (cause.status === 401 || cause.status === 403)
          return json({ error: 'forbidden' }, 403);
        if (cause.status === 404) return json({ error: 'not_found' }, 404);
        if (cause.status === 409)
          return json(
            {
              error:
                cause.code === 'payout_worker_not_configured'
                  ? 'payout_worker_not_configured'
                  : 'invalid_status_transition',
            },
            409,
          );
      }
      log.error('payout_worker_failed');
      return json({ error: 'internal_error' }, 500);
    }
  };
}
