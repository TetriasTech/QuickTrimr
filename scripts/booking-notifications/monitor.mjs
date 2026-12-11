import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

import { queryLocal } from '../db/verify.mjs';

const project = 'quicktrimr_booking_push_test';
const [workdir, receiver] = process.argv.slice(2);
assert.ok(
  workdir && receiver,
  'Pass the disposable workdir and local alert receiver.',
);
assert.match(
  readFileSync(workdir + '/supabase/config.toml', 'utf8'),
  /^project_id = "quicktrimr_booking_push_test"$/m,
);
const destination = new URL(receiver);
assert.ok(destination.port);
assert.equal(destination.href, `http://127.0.0.1:${destination.port}/`);

const query = (name) =>
  JSON.parse(queryLocal(`select private.${name}()`, project));
const intervalMs = query('booking_push_config').healthCheckSeconds * 1000;
assert.ok(Number.isSafeInteger(intervalMs) && intervalMs > 0);

let observedAt;
let lastReasons;
for (;;) {
  let reasons, now;
  try {
    const health = query('booking_push_health');
    now = Date.parse(health.serverNow);
    reasons = [
      ...(health.stale ? ['stale_heartbeat'] : []),
      ...(health.overdue ? ['overdue_dispatch'] : []),
      ...(Date.parse(health.lastFailureAt) > (observedAt ?? now - intervalMs)
        ? ['failed_run']
        : []),
    ];
  } catch {
    reasons = ['database_unreachable'];
  }
  if (reasons.join(',') !== lastReasons || reasons.includes('failed_run')) {
    try {
      const response = await fetch(destination, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          worker: 'booking-push',
          status: reasons.length ? 'alert' : 'recovered',
          reasons,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(intervalMs),
      });
      if (!response.ok) throw new Error('Alert delivery failed');
      lastReasons = reasons.join(',');
    } catch {
      console.error('Booking push alert delivery failed.');
      await delay(intervalMs);
      continue;
    }
  }
  observedAt = now ?? observedAt;
  await delay(intervalMs);
}
