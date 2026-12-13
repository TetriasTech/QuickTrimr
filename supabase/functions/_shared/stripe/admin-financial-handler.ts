import {
  ADMIN_REFUND_OPERATION_STATE,
  USER_ROLE_VALUE,
} from '@quicktrimr/shared';
import {
  adminIssueRefundRequestSchema,
  adminIssueRefundResponseSchema,
  adminRefundPendingResponseSchema,
  adminResolveDisputeRequestSchema,
  adminResolveDisputeResponseSchema,
  postgresUuidSchema,
} from '@quicktrimr/validation';
import { z } from 'zod';

import { createStoredRoleVerifier } from '../auth/stored-role.ts';
import { edgeLog } from '../logging/context.ts';
import { loggedMutationFetch } from '../logging/transport.ts';
import { json } from '../responses/json.mts';

import { adminRefundJobSchema } from './admin-refund.ts';

import type { AdminRefundJob, AdminRefundProvider } from './admin-refund.ts';

const operationSchema = z.strictObject({
  operationId: postgresUuidSchema,
  state: z.enum(Object.values(ADMIN_REFUND_OPERATION_STATE)),
  receipt: z.unknown(),
});
const workSchema = z.strictObject({
  jobs: z.array(adminRefundJobSchema),
  concurrency: z.number().int().positive(),
});
const errorSchema = z.object({
  message: z.string(),
  details: z.string().nullable(),
});
const errors = z.enum([
  'refund_review_changed',
  'refund_not_eligible',
  'dispute_already_resolved',
  'invalid_status_transition',
]);
type Options = {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  provider: AdminRefundProvider;
  fetcher?: typeof fetch;
  log?: Pick<Console, 'error'>;
};

export function createAdminFinancialWorkflow({
  supabaseUrl,
  anonKey,
  serviceRoleKey,
  provider,
  fetcher = loggedMutationFetch,
  log = edgeLog,
}: Options) {
  const baseUrl = new URL(supabaseUrl);
  const serviceAuth = `Bearer ${serviceRoleKey}`;
  const verifyRole = createStoredRoleVerifier({ baseUrl, anonKey, fetcher });
  const rpc = (
    name: string,
    body: Record<string, unknown>,
    authorization = serviceAuth,
  ) =>
    fetcher(new URL('/rest/v1/rpc/' + name, baseUrl), {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        authorization,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    });

  async function claim(operationId: string | null, authorization: string) {
    const result = await rpc(
      'claim_admin_financial_operations',
      { p_operation_id: operationId },
      authorization,
    );
    if (!result.ok) throw new Error('Refund claim unavailable.');
    return workSchema.parse(await result.json());
  }

  async function process(job: AdminRefundJob) {
    try {
      const fact = await provider(job);
      const response = await rpc('finish_admin_financial_operation', {
        p_operation_id: job.operationId,
        p_claim_id: job.claimId,
        p_fact: fact,
      });
      if (!response.ok) throw new Error('Refund commit unavailable.');
      return operationSchema.parse(await response.json());
    } catch {
      log.error('admin_financial.reconciliation_pending');
      try {
        const released = await rpc('finish_admin_financial_operation', {
          p_operation_id: job.operationId,
          p_claim_id: job.claimId,
          p_fact: null,
        });
        if (!released.ok) log.error('admin_financial.claim_release_pending');
      } catch {
        log.error('admin_financial.claim_release_pending');
      }
      return null;
    }
  }

  async function sweep(authorization: string) {
    const batch = await claim(null, authorization);
    for (
      let offset = 0;
      offset < batch.jobs.length;
      offset += batch.concurrency
    )
      await Promise.all(
        batch.jobs.slice(offset, offset + batch.concurrency).map(process),
      );
    return batch.jobs.length;
  }

  function handler(kind: 'resolution' | 'refund') {
    const input =
      kind === 'resolution'
        ? adminResolveDisputeRequestSchema
        : adminIssueRefundRequestSchema;
    const receipt =
      kind === 'resolution'
        ? adminResolveDisputeResponseSchema
        : adminIssueRefundResponseSchema;
    return async (request: Request): Promise<Response> => {
      if (request.method !== 'POST')
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
      const authorization = request.headers.get('authorization');
      try {
        const identity = await verifyRole(authorization, USER_ROLE_VALUE.ADMIN);
        if ('error' in identity || authorization === null)
          return 'error' in identity
            ? json({ error: identity.error }, identity.status)
            : json({ error: 'unauthenticated' }, 401);
        const parsed = input.safeParse(await request.json().catch(() => null));
        if (!parsed.success) {
          const fields: Record<string, string> = {};
          for (const issue of parsed.error.issues)
            fields[String(issue.path[0] ?? '_request')] ??= issue.message;
          return json({ error: 'validation_failed', fields }, 422);
        }
        const approved = await rpc(
          'authorize_admin_financial_operation',
          { p_intent: parsed.data },
          authorization,
        );
        if (!approved.ok) {
          if (approved.status === 403) return json({ error: 'forbidden' }, 403);
          if (approved.status === 404) return json({ error: 'not_found' }, 404);
          const error = errorSchema.safeParse(
            await approved.json().catch(() => null),
          );
          if (approved.status === 422 && error.success && error.data.details)
            return json(
              {
                error: 'validation_failed',
                fields: { [error.data.details]: 'Invalid or out of bounds' },
              },
              422,
            );
          const code = errors.safeParse(error.data?.message);
          if (approved.status === 409 && code.success)
            return json({ error: code.data }, 409);
          throw new Error('Refund authorisation unavailable.');
        }

        let operation = operationSchema.parse(await approved.json());
        if (operation.state === ADMIN_REFUND_OPERATION_STATE.PENDING) {
          try {
            const {
              jobs: [job],
            } = await claim(operation.operationId, serviceAuth);
            if (job) operation = (await process(job)) ?? operation;
          } catch {
            log.error('admin_financial.work_queued');
          }
        }
        const headers = { 'Cache-Control': 'no-store' };
        if (operation.state === ADMIN_REFUND_OPERATION_STATE.SUCCEEDED)
          return json(receipt.parse(operation.receipt), 200, headers);
        if (operation.state === ADMIN_REFUND_OPERATION_STATE.FAILED)
          return json(
            {
              error: 'stripe_unavailable',
              fields: { operationId: operation.operationId },
            },
            502,
            headers,
          );
        if (operation.state === ADMIN_REFUND_OPERATION_STATE.REVIEW)
          return json(
            {
              error: 'refund_requires_review',
              fields: { operationId: operation.operationId },
            },
            409,
            headers,
          );
        return json(
          adminRefundPendingResponseSchema.parse({
            operationId: operation.operationId,
            refundStatus: ADMIN_REFUND_OPERATION_STATE.PENDING,
          }),
          202,
          headers,
        );
      } catch {
        log.error('admin_financial.request_failed');
        return json({ error: 'internal_error' }, 500);
      }
    };
  }
  return { handler, sweep };
}
