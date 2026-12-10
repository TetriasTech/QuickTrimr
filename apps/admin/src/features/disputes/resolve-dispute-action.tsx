'use client';

// Client interactivity covers the preview, reason dialog and result refresh.
import {
  ADMIN_REFUND_OPERATION_STATE,
  DISPUTE_STATUS_VALUE as DISPUTE,
  toIntegerCents,
} from '@quicktrimr/shared';
import { adminResolveDisputeRequestSchema } from '@quicktrimr/validation';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useTransition } from 'react';

import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DetailPanel } from '@/components/admin/layout';
import { Money } from '@/components/admin/presentation';
import { Button } from '@/components/ui/button';
import { FinancialBreakdown } from '@/features/finance/financial-breakdown';

import {
  financialOptions,
  outcomeOptions,
  partialRefundCents,
  resolutionImpact,
} from './resolution';
import { checkResolution, confirmResolution } from './resolution-actions';

import type { FinancialOutcome, ResolutionOutcome } from './resolution';
import type { ResolutionResult } from './resolution-actions';
import type { ResolutionView } from './resolution-context';
import type { AdminResolveDisputeResponse } from '@quicktrimr/validation';

function AppliedResolution({
  receipt,
}: {
  receipt: AdminResolveDisputeResponse;
}) {
  return (
    <>
      <p role="status" className="mb-3 font-medium">
        {outcomeOptions[receipt.status]} applied
      </p>
      <FinancialBreakdown
        refundCents={receipt.refundCents}
        barberCents={receipt.barberNetCents}
        commissionCents={receipt.platformRetainedCents}
        stripeFeeCents={receipt.retainedProcessingFeeCents}
        platformNetCents={receipt.platformAfterProcessingCents}
      />
    </>
  );
}

const inputClass =
  'mt-1 min-h-10 w-full rounded-md border bg-background px-3 py-2 text-sm focus-visible:outline-ring';
const copy = {
  failed:
    'Stripe could not complete the refund. Nothing was changed and the dispute remains open.',
  review:
    'This settlement requires review. Check the current dispute and payment records before taking further action.',
  unknown:
    'The result is unavailable. Refresh the dispute before trying again.',
  invalid:
    'The resolution could not be validated. Refresh and review the amounts.',
  refresh:
    'The case or payment has changed. The current record is being refreshed.',
} as const;

export function ResolveDisputeAction({
  disputeId,
  context,
}: {
  disputeId: string;
  context: ResolutionView | null;
}) {
  const router = useRouter();
  const id = useId();
  const checkingRef = useRef(false);
  const [refreshing, startRefresh] = useTransition();
  const [checking, setChecking] = useState(false);
  const [outcome, setOutcome] = useState<ResolutionOutcome | ''>('');
  const [disposition, setDisposition] = useState<FinancialOutcome | ''>('');
  const [amount, setAmount] = useState('');
  const [dialog, setDialog] = useState(false);
  const [result, setResult] = useState<ResolutionResult | null>(null);
  const operation = context?.operation;
  const state = result?.status ?? operation?.state;
  const receipt =
    result?.status === 'applied' ? result.receipt : operation?.receipt;
  const preview = context?.preview;
  const financialOutcome =
    outcome === DISPUTE.RESOLVED_OPERATIONAL ? disposition : outcome;
  const isPartial = financialOutcome === DISPUTE.RESOLVED_PARTIAL_REFUND;
  const remaining = preview ? preview.capturedCents - preview.refundedCents : 0;
  const partial = isPartial ? partialRefundCents(amount, remaining - 1) : null;
  const impact =
    preview && financialOutcome
      ? resolutionImpact(preview, financialOutcome, partial)
      : null;
  const amountInvalid = isPartial && amount.trim() !== '' && partial === null;

  function refresh() {
    startRefresh(() => router.refresh());
  }
  async function show(run: () => Promise<ResolutionResult>) {
    const next = await run().catch(() => ({ status: 'unknown' as const }));
    setResult(next);
    setDialog(false);
    if (
      ['applied', 'pending', 'refresh', 'failed', 'review', 'unknown'].includes(
        next.status,
      )
    )
      refresh();
  }

  async function confirm(reason: string) {
    if (!preview || !outcome || !impact || !financialOutcome) return;
    const parsed = adminResolveDisputeRequestSchema.safeParse({
      disputeId,
      outcome,
      reviewedRefundedCents: preview.refundedCents,
      reason,
      ...(outcome === DISPUTE.RESOLVED_OPERATIONAL ? { financialOutcome } : {}),
      ...(isPartial ? { refundCents: impact.refundCents } : {}),
    });
    if (parsed.success)
      await show(() => confirmResolution({ preview, request: parsed.data }));
  }
  async function check() {
    if (checkingRef.current) return;
    checkingRef.current = true;
    setChecking(true);
    try {
      await show(() => checkResolution(disputeId));
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  }

  if (receipt)
    return (
      <DetailPanel title="Resolution">
        <AppliedResolution receipt={receipt} />
      </DetailPanel>
    );
  if (
    state === ADMIN_REFUND_OPERATION_STATE.PENDING ||
    state === ADMIN_REFUND_OPERATION_STATE.CORRECTION_DUE
  ) {
    return (
      <DetailPanel title="Resolution">
        <p role="status" className="mb-3 text-sm">
          {state === ADMIN_REFUND_OPERATION_STATE.CORRECTION_DUE
            ? 'Stripe reported a change. The outcome is being reconciled.'
            : 'Stripe is processing the approved settlement.'}
        </p>
        <Button
          variant="outline"
          disabled={checking || refreshing}
          onClick={
            operation?.canCheck
              ? () => {
                  check().catch(() => setResult({ status: 'unknown' }));
                }
              : refresh
          }
        >
          {checking || refreshing ? 'Checking…' : 'Check result'}
        </Button>
      </DetailPanel>
    );
  }
  if (state && Object.hasOwn(copy, state)) {
    const message =
      state === ADMIN_REFUND_OPERATION_STATE.FAILED && operation?.wasSettled
        ? 'Stripe reported a failure after settlement. Review the corrected payment and the current dispute status.'
        : copy[state as keyof typeof copy];
    return (
      <DetailPanel title="Resolution">
        <p role="alert" className="mb-3 text-sm">
          {message}
        </p>
        <Button
          variant="outline"
          disabled={refreshing}
          onClick={() => {
            refresh();
            // The server rechecks the current state before any new submission.
            if (
              state === 'invalid' ||
              state === 'unknown' ||
              state === 'refresh'
            )
              setResult(null);
          }}
        >
          {refreshing ? 'Refreshing…' : 'Refresh case'}
        </Button>
      </DetailPanel>
    );
  }
  if (!preview || preview.stripeFeeCents === null) {
    const active =
      context?.disputeStatus === DISPUTE.OPEN ||
      context?.disputeStatus === DISPUTE.UNDER_REVIEW;
    return (
      <DetailPanel title="Resolution">
        <p className="text-sm" role={!context ? 'alert' : undefined}>
          {!context
            ? 'Could not load the financial record.'
            : preview
              ? 'The Stripe processing fee is awaiting verification. Confirmation will be available once the fee is verified.'
              : active
                ? 'This case is unavailable for settlement. Review the current payment and earning records.'
                : 'This dispute is closed.'}
        </p>
        {(!context || active) && (
          <Button
            className="mt-3"
            variant="outline"
            disabled={refreshing}
            onClick={refresh}
          >
            {refreshing ? 'Refreshing…' : 'Refresh case'}
          </Button>
        )}
      </DetailPanel>
    );
  }

  function options(values: typeof outcomeOptions | typeof financialOptions) {
    return Object.entries(values).map(([value, label]) => (
      <option
        key={value}
        value={value}
        disabled={
          (value === DISPUTE.RESOLVED_BARBER_PAID &&
            (preview?.refundedCents ?? 0) > 0) ||
          (value === DISPUTE.RESOLVED_PARTIAL_REFUND && remaining <= 1)
        }
      >
        {label}
      </option>
    ));
  }
  return (
    <DetailPanel title="Resolve dispute">
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <div>
          <label className="text-sm font-semibold" htmlFor={`${id}-outcome`}>
            Outcome
          </label>
          <select
            id={`${id}-outcome`}
            className={inputClass}
            value={outcome}
            onChange={(event) => {
              setOutcome(event.target.value as ResolutionOutcome | '');
              setDisposition('');
              setAmount('');
            }}
          >
            <option value="">Choose an outcome</option>
            {options(outcomeOptions)}
          </select>
        </div>
        {outcome === DISPUTE.RESOLVED_OPERATIONAL && (
          <div>
            <label
              className="text-sm font-semibold"
              htmlFor={`${id}-disposition`}
            >
              Financial outcome
            </label>
            <select
              id={`${id}-disposition`}
              className={inputClass}
              value={disposition}
              onChange={(event) =>
                setDisposition(event.target.value as FinancialOutcome | '')
              }
            >
              <option value="">Choose a financial outcome</option>
              {options(financialOptions)}
            </select>
          </div>
        )}
        {isPartial && (
          <div>
            <label className="text-sm font-semibold" htmlFor={`${id}-refund`}>
              Partial refund (AUD)
            </label>
            <input
              id={`${id}-refund`}
              className={inputClass}
              value={amount}
              inputMode="decimal"
              aria-invalid={amountInvalid}
              aria-describedby={`${id}-bound`}
              onChange={(event) => setAmount(event.target.value)}
            />
            <span
              id={`${id}-bound`}
              className="mt-1 block font-normal text-muted-foreground"
            >
              {amountInvalid ? 'Enter an amount between ' : 'Allowed range '}
              <Money amount={toIntegerCents(1)} /> to{' '}
              <Money amount={toIntegerCents(remaining - 1)} />. Remaining
              captured balance <Money amount={toIntegerCents(remaining)} />.
            </span>
          </div>
        )}
      </div>
      {impact && (
        <div className="mt-4 max-w-3xl rounded-lg border bg-muted/40 p-4">
          <h3 className="mb-2 text-sm font-semibold">Financial impact</h3>
          <FinancialBreakdown {...impact} />
        </div>
      )}
      <Button
        className="mt-4"
        disabled={!impact || refreshing}
        onClick={() => setDialog(true)}
      >
        Review resolution
      </Button>
      {impact && (
        <ConfirmDialog
          open={dialog}
          title="Confirm dispute resolution"
          consequence="Confirm the amounts and enter a reason to record this settlement."
          financialImpact={<FinancialBreakdown {...impact} />}
          onCancel={() => setDialog(false)}
          onConfirm={({ reason }) => confirm(reason)}
        />
      )}
    </DetailPanel>
  );
}
