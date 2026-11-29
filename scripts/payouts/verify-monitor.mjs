import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';

function sql(statement) {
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
  assert.equal(
    result.status,
    0,
    'Disposable payout monitor database is unavailable.',
  );
  return result.stdout.trim();
}
const observed = [];
let status = 500;
const receiver = createServer(async (request, response) => {
  const payload = [];
  for await (const chunk of request) payload.push(chunk);
  observed.push(JSON.parse(Buffer.concat(payload).toString()));
  response.writeHead(status).end();
});
receiver.listen(0, '127.0.0.1');
await once(receiver, 'listening');
const endpoint = 'http://127.0.0.1:' + receiver.address().port;
const job = sql(
  "select jobid from cron.job where jobname='quicktrimr.payout_worker' and active",
);
assert.match(
  job,
  /^\d+$/,
  'Start and verify the disposable worker before this check.',
);
const before = sql(
  'select count(*) from private.stripe_payout_attempts where stripe_payout_id is not null',
);
const heartbeat = sql(
  'select heartbeat_at from private.payout_worker where singleton',
);
assert.notEqual(heartbeat, '');
async function checkMonitor() {
  const child = spawn(
    process.execPath,
    ['scripts/payouts/monitor.mjs', endpoint, '--once'],
    {
      stdio: 'ignore',
    },
  );
  const [code] = await once(child, 'exit');
  return code;
}
try {
  sql(`select cron.alter_job(${job},active=>false);
    update private.payout_worker set heartbeat_at=clock_timestamp()-interval '181 seconds';`);
  assert.equal(
    await checkMonitor(),
    1,
    'A failed alert send must be reported.',
  );
  status = 200;
  assert.equal(
    await checkMonitor(),
    0,
    'Local alert receiver should then accept a new check.',
  );
  assert.equal(observed.length, 2);
  for (const alert of observed) {
    assert.deepEqual(Object.keys(alert).sort(), [
      'reasons',
      'status',
      'worker',
    ]);
    assert.equal(alert.worker, 'payouts');
    assert.equal(alert.status, 'alert');
    assert.ok(alert.reasons.includes('stale_heartbeat'));
  }
  assert.equal(
    sql(
      'select count(*) from private.stripe_payout_attempts where stripe_payout_id is not null',
    ),
    before,
  );
  console.log(
    'PASS A separate monitor detected a paused cron with stale heartbeat. Failed alert delivery preserved the financial records.',
  );
} finally {
  sql(`select cron.alter_job(${job},active=>true);
    update private.payout_worker set heartbeat_at='${heartbeat}'::timestamptz;`);
  receiver.close();
}
