import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

import { workerConfig } from '../availability/worker-operator.mjs';
import { sqlValue as q } from '../db/core-fixtures.mjs';

import { query, parallelQuery } from './local.mjs';

const operations = JSON.parse(query('select private.reliability_operations()'));
assert.deepEqual(
  operations,
  workerConfig('CFG-RELIABILITY-RECOVERY-WORKER-OPERATIONS'),
);
const install = readFileSync(
  new URL(
    '../../supabase/operations/barber-reliability-recovery.sql',
    import.meta.url,
  ),
  'utf8',
);
const primary = 'quicktrimr.reliability_recovery.primary';
const reconcile = 'quicktrimr.reliability_recovery.reconcile';
const sample = q(randomUUID());
const barber = (index) => `md5(${sample}||(${index})::text)::uuid`;
const identifiers = `select ${barber('n')} from generate_series(1,${operations.peakDueBarbers}) n`;
const target = barber(1);
const asJson = (sql) => JSON.parse(query(sql));
const run = (mode) =>
  asJson(`select private.run_reliability_recovery(${q(mode)})`);
const counts = () =>
  asJson(`select jsonb_build_object(
  'pending', count(*) filter (where next_recovery_at is not null),
  'recovered', count(*) filter (where level='good_standing')
) from public.barber_reliability_state where id in (${identifiers})`);

// A prior interrupted test may have left its disposable fixtures due.
while (run('reconcile').processed > 0) {
  /* clear the old fixture deadlines */
}
query(install);
try {
  assert.deepEqual(
    query(
      `select schedule from cron.job where jobname in (${q(primary)},${q(reconcile)}) order by jobname`,
    ).split('\n'),
    [
      `*/${operations.sweepSeconds / 60} * * * *`,
      `*/${operations.reconcileSeconds / 60} * * * *`,
    ],
  );
  query(`
    insert into auth.users(id,email) select id,id||'@example.invalid' from (${identifiers}) as a(id);
    insert into public.profiles(id,role,verification_status) select id,'barber','not_started' from (${identifiers}) as a(id);
    insert into public.barber_profiles(id) ${identifiers};
    alter table public.barber_reliability_events disable trigger prepare_reliability_offence;
    alter table public.barber_reliability_events disable trigger apply_reliability_offence;
    insert into public.barber_reliability_events(barber_id,cancellation_offence,created_at,policy)
      select ${barber(`(n-1)%${operations.peakDueBarbers}+1`)},true,
        clock_timestamp()-interval '365 days',private.reliability_config()
      from generate_series(1,${operations.peakHistoricalEvents}) n;
    insert into public.barber_reliability_events(barber_id,cancellation_offence,created_at,policy)
      select id,true,statement_timestamp()+interval '15 seconds'-
        (private.reliability_config()->>'windowDays')::integer*interval '24 hours',
        private.reliability_config() from (${identifiers}) as a(id);
    alter table public.barber_reliability_events enable trigger prepare_reliability_offence;
    alter table public.barber_reliability_events enable trigger apply_reliability_offence;
    select count(*) from (${identifiers}) as a(id)
      cross join lateral private.persist_reliability(
        id,statement_timestamp(),private.reliability_config(),null,null,null
      );
  `);
  const due = query(
    `select next_recovery_at from public.barber_reliability_state where id=${target}`,
  );
  assert.ok(Date.parse(due) > Date.now());
  assert.equal(run('reconcile').processed, 0);
  assert.deepEqual(counts(), {
    pending: operations.peakDueBarbers,
    recovered: 0,
  });
  query(
    'analyze public.barber_reliability_state; analyze public.barber_reliability_events;',
  );
  const plan = query(`explain select id from public.barber_reliability_state
    where next_recovery_at <= statement_timestamp() order by next_recovery_at,id limit ${operations.batchSize}`);
  assert.match(plan, /reliability_state_due/);

  const deadline =
    Date.parse(due) + operations.peakRecoveryLatenessSecondsExclusive * 1000;
  while (counts().pending > 0) {
    assert.ok(
      Date.now() < deadline,
      'Real cron recovery exceeded approved peak lateness.',
    );
    await delay(1500);
  }
  assert.deepEqual(counts(), {
    pending: 0,
    recovered: operations.peakDueBarbers,
  });
  const proof = asJson(`select jsonb_build_object(
    'recoveries',count(*), 'uniqueBarbers',count(distinct entity_id),
    'minLateness',min(extract(epoch from created_at-(metadata->>'dueAt')::timestamptz)),
    'maxLateness',max(extract(epoch from created_at-(metadata->>'dueAt')::timestamptz)),
    'historicalEvents',(select count(*)- ${operations.peakDueBarbers}
      from public.barber_reliability_events where barber_id in (${identifiers})),
    'largestBatch',(select max(processed) from private.reliability_recovery_runs),
    'failed',(select sum(failed) from private.reliability_recovery_runs)
  ) from public.audit_logs where action='reliability.recovered' and entity_id in (${identifiers})`);
  assert.equal(proof.historicalEvents, operations.peakHistoricalEvents);
  assert.equal(proof.recoveries, operations.peakDueBarbers);
  assert.equal(proof.uniqueBarbers, operations.peakDueBarbers);
  assert.ok(proof.largestBatch <= operations.batchSize);
  assert.ok(
    proof.minLateness >= 0 &&
      proof.maxLateness < operations.peakRecoveryLatenessSecondsExclusive,
  );
  assert.equal(proof.failed, 0);
  assert.deepEqual(run('reconcile'), { processed: 0, failed: 0 });
  console.log(
    'PASS real pg_cron peak, no early recovery, bounded index and idempotency',
    JSON.stringify(proof),
  );

  // Both schedules are removed. A separate process must still detect lag.
  query(
    `select cron.unschedule(${q(primary)}); select cron.unschedule(${q(reconcile)});`,
  );
  query(`
    update public.barber_reliability_state set level='watch', automatic_level='watch', offence_count=1,
      next_recovery_at=clock_timestamp()-interval '10 minutes'
    where id=${target};
    update private.reliability_recovery_runs set finished_at=clock_timestamp()-interval '10 minutes'
      where mode='primary';
    insert into private.reliability_recovery_runs(mode,finished_at,processed,failed)
      values ('reconcile',clock_timestamp(),0,1);
  `);
  assert.equal(
    query(
      `select level from private.reliability_at(${target},clock_timestamp())`,
    ),
    'good_standing',
  );

  const alerts = [];
  const server = createServer(async (request, response) => {
    const parts = [];
    for await (const part of request) parts.push(part);
    alerts.push(JSON.parse(Buffer.concat(parts).toString()));
    response.writeHead(204).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const monitor = spawn(
    process.execPath,
    [
      new URL('./monitor.mjs', import.meta.url).pathname,
      `http://127.0.0.1:${server.address().port}/`,
    ],
    { stdio: 'inherit' },
  );
  try {
    const alertDeadline = performance.now() + 15_000;
    while (!alerts.length) {
      assert.ok(
        performance.now() < alertDeadline,
        'Independent monitor did not report paused cron.',
      );
      await delay(100);
    }
    assert.deepEqual(alerts[0], {
      worker: 'barber-reliability-recovery',
      status: 'alert',
      reasons: ['stale_heartbeat', 'overdue_recovery', 'failed_run'],
    });

    // An interrupted start rolls back its state and releases its transaction claim.
    const result = await promisify(execFile)(
      'docker',
      [
        'exec',
        'supabase_db_quicktrimr_reliability_test',
        'psql',
        '-X',
        '-U',
        'postgres',
        '-Atq',
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        "begin; select private.run_reliability_recovery('reconcile'); rollback;",
      ],
      { encoding: 'utf8' },
    );
    assert.equal(JSON.parse(result.stdout.trim()).processed, 1);
    assert.equal(
      query(
        `select level from public.barber_reliability_state where id=${target}`,
      ),
      'watch',
    );
    assert.equal(run('reconcile').processed, 1);
    assert.equal(run('reconcile').processed, 0);
    await parallelQuery("select private.run_reliability_recovery('primary')");
    assert.equal(
      query(
        `select level from public.barber_reliability_state where id=${target}`,
      ),
      'good_standing',
    );

    const healthyDeadline =
      performance.now() + (operations.healthCheckSeconds + 15) * 1000;
    while (alerts.length < 2) {
      assert.ok(
        performance.now() < healthyDeadline,
        'Independent monitor did not report recovery.',
      );
      await delay(250);
    }
    assert.deepEqual(alerts[1], {
      worker: 'barber-reliability-recovery',
      status: 'recovered',
      reasons: [],
    });
  } finally {
    monitor.kill();
    server.close();
  }
  console.log(
    'PASS stopped cron, exact live recovery, rollback retry and independent redacted alert/recovery delivery',
  );
} finally {
  query(
    `select cron.unschedule(jobid) from cron.job where jobname in (${q(primary)},${q(reconcile)})`,
  );
}
