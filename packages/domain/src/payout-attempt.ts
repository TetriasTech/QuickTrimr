export type PayoutOperation = 'transfer' | 'bank_payout';

type PayoutAttemptState = {
  transferId: string | null;
  payoutId: string | null;
  returnedAt: string | null;
  noEffect: boolean;
};

export function nextPayoutStep<Attempt extends PayoutAttemptState>(
  attempts: readonly Attempt[],
):
  | { kind: 'reconcile'; attempt: Attempt }
  | { kind: 'create'; operation: PayoutOperation } {
  const unconfirmed = attempts.find(
    (attempt) =>
      !attempt.noEffect &&
      attempt.transferId === null &&
      attempt.payoutId === null,
  );
  if (unconfirmed) return { kind: 'reconcile', attempt: unconfirmed };

  const latestBank = [...attempts]
    .reverse()
    .find((attempt) => attempt.payoutId !== null);
  if (latestBank && latestBank.returnedAt === null)
    return { kind: 'reconcile', attempt: latestBank };

  const funded = attempts.some((attempt) => attempt.transferId !== null);
  return { kind: 'create', operation: funded ? 'bank_payout' : 'transfer' };
}
