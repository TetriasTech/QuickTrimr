import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

import { availabilityWorkerHealth } from '../../packages/domain/src/index.ts';
import { queryLocal } from '../db/verify.mjs';

const [workdir, receiver, mode] = process.argv.slice(2);
assert.ok(
  workdir && receiver && [undefined, '--once'].includes(mode),
  'Usage: node scripts/booking-eta/monitor.mjs WORKDIR http://127.0.0.1:PORT [--once]',
);
const project = 'quicktrimr_eta_test';
assert.match(
  readFileSync(workdir + '/supabase/config.toml', 'utf8'),
  /^project_id = "quicktrimr_eta_test"$/m,
);
const destination = new URL(receiver);
assert.equal(destination.href, 'http://127.0.0.1:' + destination.port + '/');
assert.ok(destination.port, 'Use a dedicated loopback receiver.');
const jsonQuery = (query) => JSON.parse(queryLocal(query, project));
const config = jsonQuery('select private.available_now_worker_config()');
const interval = config.healthCheckSeconds * 1000;
const timestamp = (value) => (value === null ? null : Date.parse(value));
let lastObservation;
let previousReasons;
do {
  let reasons, observedAt, failedAt;
  try {
    const snapshot = jsonQuery('select private.booking_eta_worker_health()');
    observedAt = timestamp(snapshot.serverNow);
    failedAt = timestamp(snapshot.lastFailure);
    const health = availabilityWorkerHealth(
      timestamp(snapshot.lastSuccess),
      timestamp(snapshot.oldestDue),
      failedAt > (lastObservation ?? observedAt - interval) ? 1 : 0,
      observedAt,
      config,
    );
    reasons = [
      ...(health.staleHeartbeat ? ['stale_heartbeat'] : []),
      ...(health.overdue ? ['overdue_wakeup'] : []),
      ...(health.failedRuns ? ['failed_run'] : []),
    ];
  } catch {
    reasons = ['database_unreachable'];
  }
  const healthKey = reasons.join(',');
  if (healthKey !== previousReasons || reasons.includes('failed_run')) {
    try {
      const response = await fetch(destination, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(interval),
        body: JSON.stringify({
          worker: 'booking-eta',
          status: reasons.length ? 'alert' : 'healthy',
          reasons,
        }),
      });
      if (!response.ok)
        throw new Error('ETA health receiver rejected the notification.');
      previousReasons = healthKey;
      lastObservation = observedAt ?? lastObservation;
    } catch {
      console.error('ETA health delivery failed.');
      if (mode === '--once') process.exitCode = 1;
    }
  } else {
    lastObservation = observedAt ?? lastObservation;
  }
  if (mode !== '--once') await delay(interval);
} while (mode !== '--once');
