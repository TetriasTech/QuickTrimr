import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

import { completionFixtures } from '../db/completion-fixtures.mjs';
import { sqlValue as q } from '../db/core-fixtures.mjs';

const workdir = process.argv[2];
const { sql, fixture } = await completionFixtures(workdir);
const config = JSON.parse(
  sql('select private.booking_auto_completion_config()'),
);
const setJobs = (primary, reconciliation) =>
  sql(`select cron.alter_job(jobid, active := case when jobname='quicktrimr.auto_completion.primary'
    then ${primary} else ${reconciliation} end) from cron.job where jobname like 'quicktrimr.auto_completion.%';`);
const selectStatus = (book) =>
  sql(`select status from public.bookings where id=${q(book.id)};`);
setJobs(false, false);

const deliveries = [];
const receiver = createServer(async (request, response) => {
  try {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const message = JSON.parse(raw);
    assert.deepEqual(Object.keys(message).sort(), [
      'reasons',
      'status',
      'worker',
    ]);
    assert.equal(message.worker, 'booking-auto-completion');
    deliveries.push(message);
    response.writeHead(204).end();
  } catch {
    response.writeHead(400).end();
  }
});
receiver.listen(0, '127.0.0.1');
await once(receiver, 'listening');

const failed = fixture({
  status: 'completion_prompt_sent',
  deadlineSeconds: -config.overdueSeconds - 1,
  publicationProof: false,
});
const recoverable = fixture({
  status: 'completed_by_barber',
  deadlineSeconds: -config.overdueSeconds - 1,
});
// Run a tick that encounters the incomplete publication and then age the last
// primary heartbeat. The monitor uses real independent minute-level polls.
const result = JSON.parse(
  sql("select private.run_booking_auto_completion('reconcile');"),
);
assert.ok(result.failed > 0);
assert.equal(selectStatus(failed), 'completion_prompt_sent');
const old =
  sql(`insert into private.booking_auto_completion_runs(mode,started_at,finished_at,attempted,processed,failed)
  values('primary',now()-make_interval(days=>${config.runRetentionDays + 1}),
    now()-make_interval(days=>${config.runRetentionDays + 1}),0,0,0) returning id;`).split(
    '\n',
  )[0];
sql(`update private.booking_auto_completion_runs
  set started_at=now()-make_interval(secs=>${config.staleHeartbeatSeconds + 1}),
      finished_at=now()-make_interval(secs=>${config.staleHeartbeatSeconds + 1})
  where mode='primary' and id<>${old};`);

const monitor = spawn(
  process.execPath,
  [
    new URL('monitor.mjs', import.meta.url).pathname,
    workdir,
    `http://127.0.0.1:${receiver.address().port}/`,
  ],
  { stdio: ['ignore', 'ignore', 'inherit'] },
);
const exited = once(monitor, 'exit');
async function waitFor(predicate, seconds, label) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    if (predicate()) return;
    await delay(400);
  }
  assert.fail(label);
}

try {
  await waitFor(
    () => deliveries.length > 0,
    config.healthCheckSeconds,
    'Monitor did not independently report the stopped scheduler',
  );
  assert.deepEqual(deliveries[0], {
    worker: 'booking-auto-completion',
    status: 'alert',
    reasons: ['stale_heartbeat', 'overdue_bookings', 'failed_run'],
  });
  sql(
    `update public.bookings set status='cancelled' where id=${q(failed.id)};`,
  );

  // A real reconciliation job picks up work while the primary stays stopped.
  const dropped = fixture({
    status: 'completed_by_barber',
    deadlineSeconds: -1,
  });
  setJobs(false, true);
  await waitFor(
    () => selectStatus(dropped) === 'completed',
    config.reconcileSeconds + config.sweepSeconds,
    'Reconciliation did not recover the dropped primary work',
  );
  assert.equal(
    sql(
      `select count(*) from private.booking_auto_completion_runs where id=${old};`,
    ),
    '0',
  );
  assert.equal(
    sql(
      `select count(*) from public.booking_status_history where booking_id=${q(recoverable.id)} and to_status='completed';`,
    ),
    '1',
  );

  setJobs(true, true);
  await waitFor(
    () => deliveries.some((message) => message.status === 'recovered'),
    config.healthCheckSeconds * 2,
    'The independent monitor did not report recovery',
  );
  console.log(
    'PASS independent loopback delivery of stale heartbeat, overdue work and failed run alerts',
  );
  console.log(
    'PASS real reconciliation with primary stopped, retention of workflow history, and independent recovery delivery',
  );
} finally {
  setJobs(false, false);
  monitor.kill();
  await exited;
  receiver.close();
}
