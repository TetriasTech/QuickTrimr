import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

import { availabilityWorkerHealth } from '../../packages/domain/src/index.ts';

import { query } from './local.mjs';

const [receiver, mode] = process.argv.slice(2);
assert.ok(
  receiver &&
    (mode === undefined || mode === '--once') &&
    process.argv.length <= 4,
);
const destination = new URL(receiver);
assert.ok(
  destination.protocol === 'http:' &&
    destination.hostname === '127.0.0.1' &&
    destination.port &&
    !destination.username &&
    !destination.password &&
    !destination.search &&
    !destination.hash &&
    destination.pathname === '/',
  'The local test receiver must be a plain loopback HTTP URL.',
);
const config = JSON.parse(query('select private.reliability_operations()'));
const intervalMs = config.healthCheckSeconds * 1000;
assert.ok(Number.isSafeInteger(intervalMs) && intervalMs > 0);
const timestamp = (value) => (value === null ? null : Date.parse(value));
let previousObservation;
let previousReasons = [];

do {
  let reasons, now, failure;
  try {
    const snapshot = JSON.parse(
      query('select private.reliability_recovery_health()'),
    );
    now = timestamp(snapshot.serverNow);
    failure = timestamp(snapshot.lastFailureAt);
    const health = availabilityWorkerHealth(
      timestamp(snapshot.primaryHeartbeat),
      timestamp(snapshot.oldestDueAt),
      failure !== null && failure > (previousObservation ?? now - intervalMs)
        ? 1
        : 0,
      now,
      config,
    );
    reasons = [
      ...(health.staleHeartbeat ? ['stale_heartbeat'] : []),
      ...(health.overdue ? ['overdue_recovery'] : []),
      ...(health.failedRuns ? ['failed_run'] : []),
    ];
  } catch {
    reasons = ['database_unreachable'];
  }

  if (
    reasons.join(',') !== previousReasons.join(',') ||
    (reasons.includes('failed_run') && failure > previousObservation)
  ) {
    try {
      const response = await fetch(destination, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          worker: 'barber-reliability-recovery',
          status: reasons.length ? 'alert' : 'recovered',
          reasons,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(intervalMs),
      });
      if (!response.ok)
        throw new Error('Alert receiver rejected notification.');
      previousReasons = reasons;
    } catch {
      console.error('Reliability recovery health delivery failed.');
      if (mode === '--once') process.exitCode = 1;
      else await delay(intervalMs);
      continue;
    }
  }

  previousObservation = now ?? previousObservation;
  if (mode !== '--once') await delay(intervalMs);
} while (mode !== '--once');
