'use client';

// Client interactivity handles reason entry, confirmation and preview refresh.
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { Button } from '@/components/ui/button';

import { confirmReviewVisibility } from './actions';

import type { AdminReviewImpact } from '@quicktrimr/validation';

function ratingSummary({ rating, count }: AdminReviewImpact['before']) {
  if (rating === null) return 'Unrated · 0 visible reviews';
  return `${rating.toFixed(2)} ${rating === 1 ? 'star' : 'stars'} · ${count} visible ${count === 1 ? 'review' : 'reviews'}`;
}

export function ModerationConfirmation({
  preview,
}: {
  preview: AdminReviewImpact;
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const action = preview.visible ? 'Hide review' : 'Restore review';

  async function confirm({ reason }: { reason: string }) {
    setError('');
    const result = await confirmReviewVisibility({
      request: {
        reviewId: preview.reviewId,
        visible: !preview.visible,
        reason,
      },
      expected: preview,
    });
    if (result.status === 'invalid' || result.status === 'unavailable') {
      setError(
        result.status === 'invalid'
          ? 'Enter a reason and try again.'
          : 'Could not confirm the change. Try again.',
      );
      return;
    }
    setOpen(false);
    setMessage(
      result.status === 'stale'
        ? 'The rating or visibility changed. Review the updated preview before confirming again.'
        : preview.visible
          ? 'Review hidden.'
          : 'Review restored.',
    );
    startRefresh(() => router.refresh());
  }

  return (
    <div className="space-y-3">
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      <Button
        type="button"
        disabled={refreshing}
        onClick={() => {
          setError('');
          setMessage('');
          setOpen(true);
        }}
      >
        {refreshing ? 'Refreshing review…' : action}
      </Button>
      <ConfirmDialog
        open={open}
        title={action + '?'}
        consequence={
          preview.visible
            ? 'The review and its photos will be removed from the public profile. The rating will use the remaining visible reviews.'
            : 'The review and its published photos will return to the public profile and count toward the rating.'
        }
        financialImpact={
          <dl className="space-y-3">
            <div>
              <dt className="font-semibold">Public rating before</dt>
              <dd>{ratingSummary(preview.before)}</dd>
            </div>
            <div>
              <dt className="font-semibold">Public rating after</dt>
              <dd>{ratingSummary(preview.after)}</dd>
            </div>
          </dl>
        }
        confirmLabel={action}
        error={error}
        onCancel={() => setOpen(false)}
        onConfirm={confirm}
      />
    </div>
  );
}
