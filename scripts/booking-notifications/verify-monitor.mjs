import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

import { queryLocal } from '../db/verify.mjs';

const project = 'quicktrimr_booking_push_test';
const workdir = process.argv[2];
assert.match(
  readFileSync(workdir + '/supabase/config.toml', 'utf8'),
  /^project_id = "quicktrimr_booking_push_test"$/m,
);
const sql = (command) => queryLocal(command, project);
const monitorInterval = JSON.parse(
  sql('select private.booking_push_config()'),
).healthCheckSeconds;
const schedule = (active) =>
  sql(`select cron.alter_job(jobid, active := ${active})
  from cron.job where jobname = 'quicktrimr.booking_push_worker'`);
let deliver;
const messages = [];
const server = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  messages.push(JSON.parse(body));
  response.writeHead(204).end();
  deliver?.();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');

async function waitForMessage(matches) {
  const deadline = AbortSignal.timeout(monitorInterval * 1000 + 30_000);
  while (!messages.some(matches)) {
    await new Promise((resolve, reject) => {
      deliver = resolve;
      deadline.addEventListener(
        'abort',
        () => reject(new Error('Independent alert was not observed.')),
        { once: true },
      );
    });
  }
}

let monitor;
try {
  schedule(false);
  assert.equal(
    sql(
      "select active from cron.job where jobname = 'quicktrimr.booking_push_worker'",
    ),
    'f',
  );
  sql(`update private.booking_push_worker set last_started_at = clock_timestamp() - interval '3 minutes';
    select private.enqueue_booking_push('request_received', gen_random_uuid(), gen_random_uuid(), id,
      clock_timestamp() - interval '2 minutes')
    from public.barber_profiles order by id limit 1;`);
  monitor = spawn(
    process.execPath,
    [
      'scripts/booking-notifications/monitor.mjs',
      workdir,
      `http://127.0.0.1:${server.address().port}/`,
    ],
    { stdio: 'inherit' },
  );
  await waitForMessage(
    ({ status, reasons }) =>
      status === 'alert' &&
      reasons.includes('stale_heartbeat') &&
      reasons.includes('overdue_dispatch'),
  );
  schedule(true);
  await waitForMessage(({ status }) => status === 'recovered');
  console.log(
    'Independent receiver observed a stopped-cron heartbeat and overdue dispatch alert, then recovery after the cron restart.',
  );
} finally {
  schedule(true);
  monitor?.kill();
  server.close();
}
