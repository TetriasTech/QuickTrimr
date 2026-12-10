'use client';

// Client interactivity handles level selection, reason entry and confirmation.
import { RELIABILITY_LEVEL } from '@quicktrimr/shared';
import { getStatusPresentation } from '@quicktrimr/ui/presentation';
import { reliabilityLevelSchema } from '@quicktrimr/validation';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { RecordDate, recordLinkClass } from '@/components/admin/presentation';
import { Button } from '@/components/ui/button';

import { applyReliabilityChange } from './reliability-actions';

import type { ReliabilityLevel } from '@quicktrimr/shared';
import type { AdminBarberReliabilityContext } from '@quicktrimr/validation';

const adjustableLevels = RELIABILITY_LEVEL.filter(
  (level) => level !== reliabilityLevelSchema.enum.suspended,
);
const label = (level: ReliabilityLevel) =>
  getStatusPresentation('reliability', level).label;

export function ReliabilityControls({
  barberId,
  context,
  correctionId,
}: {
  barberId: string;
  context: AdminBarberReliabilityContext;
  correctionId?: string | undefined;
}) {
  const router = useRouter();
  const [level, setLevel] = useState<ReliabilityLevel>(context.automaticLevel);
  const [intent, setIntent] = useState<
    'override' | 'suspend' | 'correct' | null
  >(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [refreshing, refresh] = useTransition();
  const suspended = context.level === reliabilityLevelSchema.enum.suspended;
  const correction = context.correction?.eligible ? context.correction : null;
  const currentPath = `/barbers/${barberId}?section=reliability`;
  const toLevel =
    intent === 'suspend'
      ? reliabilityLevelSchema.enum.suspended
      : intent === 'correct' && correction
        ? correction.level
        : level;
  const action =
    intent === 'suspend'
      ? 'Approve suspension'
      : intent === 'correct'
        ? 'Correct offence'
        : suspended
          ? 'Reinstate barber'
          : 'Set level';

  function review(next: NonNullable<typeof intent>) {
    setError('');
    setMessage('');
    setIntent(next);
  }
  async function confirm({ reason }: { reason: string }) {
    setError('');
    const result = await applyReliabilityChange({
      barberId,
      toLevel,
      reason,
      ...(intent === 'correct' ? { correctedEventId: correctionId } : {}),
    });
    if (result.status === 'unavailable' || result.status === 'invalid') {
      setError(
        'Could not confirm this change. Check the reason and try again.',
      );
      return;
    }
    setIntent(null);
    setMessage(
      result.status === 'below_threshold'
        ? 'Suspension was declined because the current offence count is below the review threshold.'
        : result.status === 'changed'
          ? 'Reliability changed while you were reviewing it. Check the refreshed record.'
          : 'Reliability updated.',
    );
    refresh(() => router.refresh());
  }

  return (
    <div className="space-y-4">
      <p className="text-sm">
        {context.acceptedAvailableNow + context.acceptedScheduled} accepted
        bookings in the last {context.windowDays} days
        {' · '}
        {context.acceptedAvailableNow} Available Now ·{' '}
        {context.acceptedScheduled} Scheduled
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1">
          <label htmlFor="reliability-level" className="text-sm font-medium">
            Reliability level
          </label>
          <select
            id="reliability-level"
            className="min-h-10 rounded-md border bg-background px-3 text-sm"
            value={level}
            disabled={refreshing}
            onChange={(event) => {
              const parsed = reliabilityLevelSchema.safeParse(
                event.target.value,
              );
              if (parsed.success) setLevel(parsed.data);
            }}
          >
            {adjustableLevels.map((item) => (
              <option key={item} value={item}>
                {label(item)}
              </option>
            ))}
          </select>
        </div>
        <Button
          type="button"
          onClick={() => review('override')}
          disabled={refreshing}
        >
          {suspended ? 'Review reinstatement' : 'Review level change'}
        </Button>
        {!suspended && (
          <Button
            type="button"
            variant="outline"
            disabled={refreshing || !context.suspensionReview}
            onClick={() => review('suspend')}
          >
            Review suspension
          </Button>
        )}
      </div>
      {!suspended && !context.suspensionReview && (
        <p className="text-sm text-muted-foreground">
          Suspension review requires {context.suspensionThreshold} current
          offences.
        </p>
      )}
      {correctionId && (
        <div className="rounded-md border p-3">
          <h3 className="text-sm font-semibold">Selected offence</h3>
          <p className="break-all text-sm text-muted-foreground">
            {correctionId}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {correction ? (
              <Button
                type="button"
                variant="outline"
                disabled={refreshing}
                onClick={() => review('correct')}
              >
                Review correction
              </Button>
            ) : (
              <p className="text-sm">
                This event cannot be corrected. It may already have a
                correction.
              </p>
            )}
            <a
              href={currentPath + '#reliability-actions'}
              className={recordLinkClass}
            >
              Clear selection
            </a>
          </div>
        </div>
      )}
      {message && (
        <p className="text-sm" role="status">
          {message}
        </p>
      )}
      <ConfirmDialog
        open={intent !== null}
        title={action + '?'}
        consequence={
          intent === 'correct'
            ? 'A correction preserves the original event and recalculates the cooldown from remaining offences.'
            : intent === 'suspend'
              ? 'Suspension prevents new bookings and requires human reinstatement. Existing bookings and earnings are preserved.'
              : 'This override ends at the next qualifying offence, correction or automatic level change. It leaves the cooldown unchanged.'
        }
        financialImpact={
          <div className="space-y-1">
            <p>
              Effective level: {label(context.level)} → {label(toLevel)}
            </p>
            {intent === 'correct' && correction && (
              <p>
                Available Now cooldown after correction:{' '}
                {correction.cooldownUntil ? (
                  <RecordDate value={correction.cooldownUntil} />
                ) : (
                  'Inactive'
                )}
              </p>
            )}
          </div>
        }
        confirmLabel={action}
        error={error}
        onCancel={() => setIntent(null)}
        onConfirm={confirm}
      />
    </div>
  );
}
