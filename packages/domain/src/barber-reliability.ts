import { RELIABILITY_LEVEL, type ReliabilityLevel } from '@quicktrimr/shared';

const [goodStanding, watch, limited, restricted] = RELIABILITY_LEVEL;
const minuteMs = 60_000;
const dayMs = 24 * 60 * minuteMs;

export type ReliabilityPolicy = {
  windowDays: number;
  resetDays: number;
  cooldownMinutes: number;
  thresholds: {
    watch: number;
    limited: number;
    restricted: number;
    suspension_review: number;
  };
};

export type ReliabilityOffence = {
  occurredAtMs: number;
  policy: ReliabilityPolicy;
  excused?: boolean;
};

type AutomaticLevel = Exclude<ReliabilityLevel, 'suspended'>;

function levelForCount(
  count: number,
  thresholds: ReliabilityPolicy['thresholds'],
): AutomaticLevel {
  if (count >= thresholds.restricted) return restricted;
  if (count >= thresholds.limited) return limited;
  if (count >= thresholds.watch) return watch;
  return goodStanding;
}

/** RULE-RELY-06. Only an explicit human action can suspend. */
export function automaticReliability(
  offences: readonly ReliabilityOffence[],
  nowMs: number,
  policy: ReliabilityPolicy,
) {
  const windowMs = policy.windowDays * dayMs;
  const times = offences
    .filter(
      ({ occurredAtMs, excused }) =>
        !excused && nowMs - windowMs < occurredAtMs && occurredAtMs <= nowMs,
    )
    .map(({ occurredAtMs }) => occurredAtMs)
    .sort((left, right) => left - right);
  const count = times.length;
  const level = levelForCount(count, policy.thresholds);
  const first = times[0];
  const last = times.at(-1);
  const threshold = level === goodStanding ? null : policy.thresholds[level];
  const levelBoundary =
    threshold === null ? undefined : times[count - threshold];

  return {
    count,
    level,
    suspensionReviewEligible: count >= policy.thresholds.suspension_review,
    nextExpiryAtMs: first === undefined ? null : first + windowMs,
    nextLevelChangeAtMs:
      levelBoundary === undefined ? null : levelBoundary + windowMs,
    recoveryEligibleAtMs:
      last === undefined ? null : last + policy.resetDays * dayMs,
  };
}

/** Called at the original offence instant, with the policy then in effect. */
export function offenceCooldownDeadline(
  offences: readonly ReliabilityOffence[],
  offence: ReliabilityOffence,
): number | null {
  const { occurredAtMs, policy } = offence;
  if (
    offence.excused ||
    automaticReliability(offences, occurredAtMs, policy).count <
      policy.thresholds.limited
  )
    return null;
  return occurredAtMs + policy.cooldownMinutes * minuteMs;
}

/** RULE-RELY-07. Replay surviving triggers only on a reasoned correction. */
export function correctedReliabilityCooldown(
  survivingOffences: readonly ReliabilityOffence[],
  nowMs: number,
): number | null {
  let latest: number | null = null;
  for (const offence of survivingOffences) {
    if (
      offence.occurredAtMs > nowMs ||
      offence.occurredAtMs + offence.policy.cooldownMinutes * minuteMs <= nowMs
    )
      continue;
    const deadline = offenceCooldownDeadline(survivingOffences, offence);
    if (deadline !== null && (latest === null || deadline > latest))
      latest = deadline;
  }
  return latest;
}
