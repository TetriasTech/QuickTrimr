// RULE-DISPUTE-09 and CFG-CLIENT-DISPUTE-DESCRIPTION-LENGTH.
export const CLIENT_DISPUTE_REASONS = [
  'service_not_provided',
  'service_issue',
  'conduct_or_safety',
  'other',
] as const;

export const clientDisputeDescriptionLength = { min: 1, max: 1000 } as const;
