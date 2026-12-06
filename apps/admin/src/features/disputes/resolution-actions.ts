'use server';

import {
  adminConfirmResolutionSchema,
  adminRefundPendingResponseSchema,
  errorResponseSchema,
  adminResolveDisputeResponseSchema,
  postgresUuidSchema,
} from '@quicktrimr/validation';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { redirect } from 'next/navigation';

import { createVerifiedAdminReader } from '@/lib/auth/read-provider';

import { resolutionImpact } from './resolution';
import { readResolutionContext } from './resolution-context';

import type {
  AdminResolveDisputeRequest,
  AdminResolveDisputeResponse,
} from '@quicktrimr/validation';

export type ResolutionResult =
  | { status: 'applied'; receipt: AdminResolveDisputeResponse }
  | {
      status:
        'pending' | 'failed' | 'review' | 'refresh' | 'invalid' | 'unknown';
    };

async function applyResolution(
  provider: Awaited<ReturnType<typeof createVerifiedAdminReader>>,
  request: AdminResolveDisputeRequest,
): Promise<ResolutionResult> {
  const response = await provider.functions.invoke<unknown>(
    'admin-resolve-dispute',
    {
      body: request,
    },
  );
  if (response.error instanceof FunctionsHttpError) {
    const http = response.error.context as Response;
    if ([401, 403].includes(http.status)) redirect('/login?reason=expired');
    const failure = errorResponseSchema.safeParse(
      await http.json().catch(() => null),
    );
    if (failure.success) {
      const { error, fields } = failure.data;
      if (
        http.status === 502 &&
        error === 'stripe_unavailable' &&
        postgresUuidSchema.safeParse(fields?.operationId).success
      )
        return { status: 'failed' };
      if (http.status === 409 && error === 'refund_requires_review')
        return { status: 'review' };
      if ([404, 409].includes(http.status)) return { status: 'refresh' };
      if (http.status === 422) return { status: 'invalid' };
    }
    return { status: 'unknown' };
  }
  if (response.error) return { status: 'unknown' };
  if (adminRefundPendingResponseSchema.safeParse(response.data).success)
    return { status: 'pending' };
  const result = adminResolveDisputeResponseSchema.safeParse(response.data);
  return result.success && result.data.disputeId === request.disputeId
    ? { status: 'applied', receipt: result.data }
    : { status: 'unknown' };
}

export async function confirmResolution(
  input: unknown,
): Promise<ResolutionResult> {
  const provider = await createVerifiedAdminReader();
  const parsed = adminConfirmResolutionSchema.safeParse(input);
  if (!parsed.success || parsed.data.request.replacesOperationId)
    return { status: 'invalid' };
  const { request, preview: reviewed } = parsed.data;
  const context = await readResolutionContext(provider, request.disputeId);
  if (!context) return { status: 'unknown' };
  const { preview } = context;
  if (
    !preview ||
    preview.stripeFeeCents === null ||
    preview.capturedCents !== reviewed.capturedCents ||
    preview.commissionCents !== reviewed.commissionCents ||
    preview.stripeFeeCents !== reviewed.stripeFeeCents ||
    preview.refundedCents !== reviewed.refundedCents ||
    preview.refundedCents !== request.reviewedRefundedCents
  )
    return { status: 'refresh' };
  const outcome =
    'financialOutcome' in request ? request.financialOutcome : request.outcome;
  if (
    !resolutionImpact(
      preview,
      outcome,
      'refundCents' in request ? request.refundCents : null,
    )
  )
    return { status: 'invalid' };
  return applyResolution(provider, request);
}

export async function checkResolution(
  disputeId: unknown,
): Promise<ResolutionResult> {
  const provider = await createVerifiedAdminReader();
  const parsed = postgresUuidSchema.safeParse(disputeId);
  if (!parsed.success) return { status: 'invalid' };
  const context = await readResolutionContext(provider, parsed.data, true);
  if (!context) return { status: 'unknown' };
  const { pendingRequest, operation } = context;
  if (pendingRequest) return applyResolution(provider, pendingRequest);
  if (operation?.receipt)
    return { status: 'applied', receipt: operation.receipt };
  if (operation?.state === 'pending') return { status: 'pending' };
  return { status: 'refresh' };
}
