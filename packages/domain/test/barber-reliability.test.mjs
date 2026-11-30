import assert from 'node:assert/strict';
import test from 'node:test';

import {
  automaticReliability,
  correctedReliabilityCooldown,
  offenceCooldownDeadline,
} from '../src/index.ts';

const policy = {
  windowDays: 30,
  resetDays: 30,
  cooldownMinutes: 60,
  thresholds: { watch: 1, limited: 2, restricted: 3, suspension_review: 4 },
};
const dates = (...times) =>
  times.map((time) => ({ occurredAtMs: Date.parse(time), policy }));
const offences = dates(
  '2026-10-01T10:00:00Z',
  '2026-10-05T10:00:00Z',
  '2026-10-10T10:00:00Z',
);

test('RULE-RELY-06 matches every UTC row, including recovery when the app is closed', () => {
  const rows = [
    ['2026-10-01T10:00:00Z', 1, 'watch', false],
    ['2026-10-05T10:00:00Z', 2, 'limited', true],
    ['2026-10-05T11:00:00Z', 2, 'limited', false],
    ['2026-10-10T10:00:00Z', 3, 'restricted', true],
    ['2026-10-10T11:00:00Z', 3, 'restricted', false],
    ['2026-10-31T10:00:00Z', 2, 'limited', false],
    ['2026-11-04T10:00:00Z', 1, 'watch', false],
    ['2026-11-09T10:00:00Z', 0, 'good_standing', false],
  ];
  for (const [time, count, level, cooldown] of rows) {
    const now = Date.parse(time);
    const result = automaticReliability(offences, now, policy);
    assert.equal(result.count, count, time);
    assert.equal(result.level, level, time);
    assert.equal(
      correctedReliabilityCooldown(offences, now) !== null,
      cooldown,
      time,
    );
  }
  assert.equal(
    automaticReliability(
      offences,
      Date.parse('2026-10-31T09:59:59.999Z'),
      policy,
    ).count,
    3,
  );
  assert.equal(
    automaticReliability(
      offences,
      Date.parse('2026-11-09T10:00:00.001Z'),
      policy,
    ).count,
    0,
  );
  assert.equal(
    correctedReliabilityCooldown(
      offences,
      Date.parse('2026-10-05T10:59:59.999Z'),
    ),
    Date.parse('2026-10-05T11:00:00Z'),
  );
  assert.equal(
    correctedReliabilityCooldown(
      offences,
      Date.parse('2026-10-05T11:00:00.001Z'),
    ),
    null,
  );
});

test('automatic escalation never suspends and uses the supplied policy', () => {
  const events = [
    ...offences,
    ...dates('2026-10-12T10:00:00Z', '2026-10-13T10:00:00Z'),
  ];
  const now = events.at(-1).occurredAtMs;
  const result = automaticReliability(events, now, policy);
  assert.equal(result.level, 'restricted');
  assert.equal(result.suspensionReviewEligible, true);
  assert.equal(result.nextLevelChangeAtMs, Date.parse('2026-11-09T10:00:00Z'));

  const changed = {
    ...policy,
    windowDays: 1,
    resetDays: 1,
    cooldownMinutes: 5,
  };
  assert.equal(automaticReliability(events, now, changed).level, 'watch');
  const withNewPolicy = {
    ...events.at(-1),
    policy: { ...changed, thresholds: { ...changed.thresholds, limited: 1 } },
  };
  assert.equal(
    offenceCooldownDeadline(
      [...events.slice(0, -1), withNewPolicy],
      withNewPolicy,
    ),
    now + 300_000,
  );
});

test('a correction replays triggers using recorded policy and original times', () => {
  const now = Date.parse('2026-10-10T10:01:00Z');
  const [first, second, third] = offences;
  const corrected = [{ ...first, excused: true }, second, third];
  assert.equal(
    correctedReliabilityCooldown(corrected, now),
    Date.parse('2026-10-10T11:00:00Z'),
  );
  assert.equal(
    correctedReliabilityCooldown(
      [first, { ...second, excused: true }, { ...third, excused: true }],
      now,
    ),
    null,
  );

  const justAged = {
    ...first,
    occurredAtMs: Date.parse('2026-10-10T09:59:00Z') - 30 * 24 * 60 * 60_000,
  };
  const recent = [justAged, third];
  assert.equal(automaticReliability(recent, now, policy).level, 'watch');
  assert.equal(offenceCooldownDeadline(recent, third), null);

  const expiresAfterTrigger = {
    ...justAged,
    occurredAtMs: justAged.occurredAtMs + 90_000,
  };
  const surviving = [expiresAfterTrigger, third];
  assert.equal(automaticReliability(surviving, now, policy).level, 'watch');
  assert.equal(
    correctedReliabilityCooldown(surviving, now),
    Date.parse('2026-10-10T11:00:00Z'),
  );
});
