import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

import { availabilityWorkerHealth } from '../../packages/domain/src/index.ts';
import { queryLocal } from '../db/verify.mjs';

const [workdir, receiver] = process.argv.slice(2);
assert.ok(
  workdir && receiver,
  'Pass the disposable test workdir and loopback receiver URL.',
);
assert.match(
  readFileSync(workdir + '/supabase/config.toml', 'utf8'),
  /^project_id = "quicktrimr_completion_test"$/m,
);
const destination = new URL(receiver);
assert.equal(
  destination.href,
  `http://127.0.0.1:${destination.port}/`,
  'The alert receiver must be a plain loopback HTTP URL.',
);
assert.ok(destination.port);

const query = (fn) =>
  JSON.parse(
    queryLocal(`select private.${fn}()`, 'quicktrimr_completion_test'),
  );
const config = query('booking_auto_completion_config');
const intervalMs = config.healthCheckSeconds * 1000;
assert.ok(Number.isSafeInteger(intervalMs) && intervalMs > 0);

let observedAt;
let lastReasons = '';
for (;;) {
  let reasons, serverNow, failure;
  try {
    const snapshot = query('booking_auto_completion_health');
    serverNow = Date.parse(snapshot.serverNow);
    failure = Date.parse(snapshot.lastFailureAt);
    const health = availabilityWorkerHealth(
      snapshot.primaryHeartbeat === null
        ? null
        : Date.parse(snapshot.primaryHeartbeat),
      snapshot.oldestDueAt === null ? null : Date.parse(snapshot.oldestDueAt),
      failure > (observedAt ?? serverNow - intervalMs) ? 1 : 0,
      serverNow,
      config,
    );
    reasons = [
      ...(health.staleHeartbeat ? ['stale_heartbeat'] : []),
      ...(health.overdue ? ['overdue_bookings'] : []),
      ...(health.failedRuns ? ['failed_run'] : []),
    ];
  } catch {
    reasons = ['database_unreachable'];
  }
  if (lastReasons !== reasons.join(',') || reasons.includes('failed_run')) {
    try {
      const response = await fetch(destination, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          worker: 'booking-auto-completion',
          status: reasons.length ? 'alert' : 'recovered',
          reasons,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(intervalMs),
      });
      if (!response.ok) throw new Error('Alert delivery failed.');
      lastReasons = reasons.join(',');
    } catch {
      console.error('Booking auto-completion alert delivery failed.');
      await delay(intervalMs);
      continue;
    }
  }
  observedAt = serverNow ?? observedAt;
  await delay(intervalMs);
}
