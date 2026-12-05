import {
  CONNECT_REQUIREMENT_CATEGORIES,
  type ConnectRequirementCategory,
} from '@quicktrimr/shared';

import type { ConnectRequirementsSummary } from '@quicktrimr/validation';

function category(value: string): ConnectRequirementCategory {
  if (
    /(external_account|bank_account|payout_account|payout_method)/i.test(value)
  )
    return 'payout_setup';
  if (/(tos_acceptance|terms_of_service|service_agreement)/i.test(value))
    return 'terms';
  if (
    /(business_profile|business_details|company\.|company_|tax_id)/i.test(value)
  )
    return 'business';
  if (
    /(identity|individual|representative|person\.|verification|document)/i.test(
      value,
    )
  )
    return 'identity';
  return 'other';
}

type Requirements = {
  currently_due?: string[] | null;
  past_due?: string[] | null;
  pending_verification?: string[] | null;
  disabled_reason?: string | null;
};
type Entry = {
  description: string;
  awaiting_action_from: string;
  minimum_deadline: { status: string };
};

export function summarizeConnectRequirements(
  entries: readonly Entry[],
  legacy?: Requirements | null,
): ConnectRequirementsSummary {
  const actionDue = new Set(
    [...(legacy?.currently_due ?? []), ...(legacy?.past_due ?? [])].map(
      category,
    ),
  );
  const underReview = new Set(
    (legacy?.pending_verification ?? []).map(category),
  );
  for (const entry of entries) {
    if (entry.awaiting_action_from === 'stripe')
      underReview.add(category(entry.description));
    if (
      entry.awaiting_action_from === 'user' &&
      (entry.minimum_deadline.status === 'currently_due' ||
        entry.minimum_deadline.status === 'past_due')
    )
      actionDue.add(category(entry.description));
  }
  if (
    legacy?.disabled_reason === 'requirements.pending_verification' &&
    underReview.size === 0
  )
    underReview.add('other');
  if (
    (legacy?.disabled_reason === 'requirements.past_due' ||
      legacy?.disabled_reason === 'requirements.currently_due') &&
    actionDue.size === 0
  )
    actionDue.add('other');

  return {
    actionDue: CONNECT_REQUIREMENT_CATEGORIES.filter((item) =>
      actionDue.has(item),
    ),
    underReview: CONNECT_REQUIREMENT_CATEGORIES.filter((item) =>
      underReview.has(item),
    ),
  };
}
