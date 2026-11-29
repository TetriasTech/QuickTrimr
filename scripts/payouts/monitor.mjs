import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

import { availabilityWorkerHealth } from '../../packages/domain/src/index.ts';

const [receiver, mode] = process.argv.slice(2);
const destination = new URL(receiver);
assert.ok(
  destination.protocol === 'http:' &&
    destination.hostname === '127.0.0.1' &&
    destination.port &&
    !destination.username &&
    !destination.password &&
    destination.pathname === '/' &&
    !destination.search &&
    !destination.hash &&
    [undefined, '--once'].includes(mode),
  'Provide a loopback test alert receiver.',
);
function read(statement) {
  const result = spawnSync(
    'docker',
    [
      'exec',
      '-i',
      'supabase_db_quicktrimr_payout_test',
      'psql',
      '-XqAt',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'postgres',
    ],
    { encoding: 'utf8', input: statement },
  );
  if (result.status !== 0)
    throw new Error('Payout monitor database is unavailable.');
  return JSON.parse(result.stdout);
}
const config = read(
  "select value from private.platform_config where key='payout_worker_operations';",
);
const interval = config.healthCheckSeconds * 1000;
let previousReasons = '';
let lastObservation = null;
do {
  let reasons = [],
    snapshot,
    observation,
    newHold = false;
  try {
    snapshot = read('select private.payout_worker_health();');
    observation = Date.parse(snapshot.serverNow);
    const failure = Date.parse(snapshot.lastFailureAt);
    newHold =
      Date.parse(snapshot.lastActionRequiredAt) >
      (lastObservation ?? observation - interval);
    const ts = (value) => (value === null ? null : Date.parse(value));
    const health = availabilityWorkerHealth(
      ts(snapshot.heartbeatAt),
      ts(snapshot.oldestDueAt),
      failure > (lastObservation ?? observation - interval) ? 1 : 0,
      observation,
      config,
    );
    if (health.staleHeartbeat) reasons.push('stale_heartbeat');
    if (health.overdue) reasons.push('overdue_payout_work');
    if (health.failedRuns) reasons.push('failed_run');
    if (snapshot.activeHolds > 0) reasons.push('active_holds');
    if (
      ts(snapshot.nextHoldingDeadline) !== null &&
      ts(snapshot.nextHoldingDeadline) - observation <=
        config.holdingDeadlineNoticeDays * 86_400_000
    )
      reasons.push('holding_deadline_approaching');
  } catch {
    reasons = ['database_unreachable'];
  }
  const reasonKey = reasons.join(',');
  if (
    reasonKey !== previousReasons ||
    reasons.includes('failed_run') ||
    newHold
  ) {
    try {
      const response = await fetch(destination, {
        method: 'POST',
        body: JSON.stringify({
          worker: 'payouts',
          status: reasons.length ? 'alert' : 'recovered',
          reasons,
        }),
        headers: { 'content-type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(interval),
      });
      if (!response.ok) throw new Error('Test receiver rejected the alert.');
      previousReasons = reasonKey;
      lastObservation = observation ?? lastObservation;
    } catch {
      console.error('Payout worker alert delivery failed.');
      if (mode === '--once') process.exitCode = 1;
    }
  } else lastObservation = observation ?? lastObservation;
  if (mode !== '--once') await delay(interval);
} while (mode !== '--once');
