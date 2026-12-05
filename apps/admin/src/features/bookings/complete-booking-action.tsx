'use client';

// Client interactivity: the admin confirms the stored impact and enters an audit reason.
import { BOOKING_STATUS_VALUE } from '@quicktrimr/shared';
import { useState } from 'react';

import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { Money } from '@/components/admin/presentation';
import { Button } from '@/components/ui/button';

import { overrideBookingStatus } from './actions';

import type { IntegerCents } from '@quicktrimr/shared';

const errors = {
  invalid: 'Enter a reason before confirming completion.',
  dispute_open: 'An open dispute is holding this earning.',
  ineligible:
    'The stored payment or earning is ineligible. Review the booking records before retrying.',
  stale:
    'The booking is no longer eligible. Reload the record to see its current status.',
  unavailable:
    'Completion could not be confirmed. Reload the record before retrying.',
};

export function CompleteBookingAction({
  bookingId,
  barberNetCents,
}: {
  bookingId: string;
  barberNetCents: IntegerCents;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        Complete overdue booking
      </Button>
      <ConfirmDialog
        open={open}
        title="Complete overdue booking?"
        consequence="Record this booking as completed. The reason and your admin account will be recorded in its history."
        financialImpact={
          <>
            Release <Money amount={barberNetCents} /> to the barber’s available
            QuickTrimr balance.
          </>
        }
        confirmLabel="Complete booking"
        error={error}
        onCancel={() => setOpen(false)}
        onConfirm={async ({ reason }) => {
          setError(null);
          const status = await overrideBookingStatus({
            bookingId,
            toStatus: BOOKING_STATUS_VALUE.COMPLETED,
            reason,
          });
          setError(errors[status]);
        }}
      />
    </>
  );
}
