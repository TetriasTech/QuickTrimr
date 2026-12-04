import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

import { apiJson } from './api-test-helpers.mjs';
import { completionFixtures } from './completion-fixtures.mjs';
import { sqlValue as q } from './core-fixtures.mjs';

const workdir = process.argv[2];
const { project, stack, sql, fixture, tokens, users, post, rpc } =
  await completionFixtures(workdir);
assert.equal(project, 'quicktrimr_dispute_test');

const adminRoot = resolve(import.meta.dirname, '../../apps/admin');
const requireAdminPackage = createRequire(resolve(adminRoot, 'package.json'));
const { chromium } = requireAdminPackage('@playwright/test');
const next = requireAdminPackage.resolve('next/dist/bin/next');
const env = {
  ...process.env,
  NEXT_TELEMETRY_DISABLED: '1',
  NEXT_PUBLIC_SUPABASE_URL: stack.API_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: stack.ANON_KEY,
};
const origin = 'http://127.0.0.1:3102';
const artifacts = resolve(workdir, 'admin-screenshots');
mkdirSync(artifacts, { recursive: true, mode: 0o700 });
execFileSync(process.execPath, [next, 'build', '--webpack'], {
  cwd: adminRoot,
  env,
  stdio: ['ignore', 'ignore', 'inherit'],
});
const server = spawn(
  process.execPath,
  [next, 'start', '--hostname', '127.0.0.1', '--port', '3102'],
  {
    cwd: adminRoot,
    env,
    stdio: ['ignore', 'ignore', 'inherit'],
  },
);
const exited = once(server, 'exit');
let browser;
try {
  let ready = false;
  for (
    let attempt = 0;
    attempt < 40 && server.exitCode === null && !ready;
    attempt++
  ) {
    ready = await fetch(origin + '/login', {
      redirect: 'error',
      signal: AbortSignal.timeout(2000),
    }).then(
      (result) => result.ok,
      () => false,
    );
    if (!ready) await delay(200);
  }
  assert.ok(
    ready && server.exitCode === null,
    'The separate admin test server did not start.',
  );

  // All existing rows in this named disposable stack belong to test fixtures.
  // Move earlier test notices aside without deleting their durable events.
  sql(`update public.disputes d set status='resolved_operational'
    where status in ('open','under_review') and exists (
      select from private.dispute_admin_notice_events n where n.dispute_id=d.id
    );`);
  const credential = {
    email: `dispute-qa-${randomUUID()}@example.invalid`,
    password: `Disposable-${randomUUID()}`,
  };
  const loginUser = await apiJson(
    stack,
    '/auth/v1/admin/users/' + users.admin,
    stack.SERVICE_ROLE_KEY,
    {
      method: 'PUT',
      body: JSON.stringify({ ...credential, email_confirm: true }),
    },
  );
  assert.equal(loginUser.status, 200);

  browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(origin + '/login');
  await page.getByLabel('Email').fill(credential.email);
  await page.getByLabel('Password').fill(credential.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(origin + '/');
  const empty = page.getByRole('heading', {
    name: 'No active dispute notices',
  });
  await empty.waitFor();
  await empty
    .locator('..')
    .screenshot({ path: resolve(artifacts, 'no-active-disputes.png') });

  const book = fixture({ status: 'completed_by_barber', deadlineSeconds: 120 });
  const description = 'Synthetic private text excluded from the admin notice.';
  const filed = await post(
    '/functions/v1/open-dispute',
    {
      bookingId: book.id,
      reasonCategory: 'service_not_provided',
      description,
    },
    tokens.clientA,
  );
  assert.equal(filed.status, 200);
  const disputeId = filed.body.disputeId;

  // Hold the notice scan to prove the actual app exposes a loading state
  // while the server authorizes the request and waits for its data.
  const lock = spawn(
    'docker',
    [
      'exec',
      '-i',
      'supabase_db_' + project,
      'psql',
      '-XqAt',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
    ],
    {
      stdio: ['pipe', 'pipe', 'ignore'],
    },
  );
  const unlocked = once(lock, 'exit');
  const rows = createInterface({ input: lock.stdout });
  let reload;
  try {
    lock.stdin.write(
      'begin; lock table private.dispute_admin_notice_events in access exclusive mode; select 1;\n',
    );
    assert.equal((await rows[Symbol.asyncIterator]().next()).value, '1');
    reload = page.reload({ waitUntil: 'commit' });
    const loading = page
      .getByRole('status')
      .filter({ hasText: 'Loading admin workspace' });
    await loading.waitFor({ timeout: 5000 });
    await loading.screenshot({ path: resolve(artifacts, 'loading.png') });
  } finally {
    lock.stdin.end('rollback;\n');
    await unlocked;
    rows.close();
    await reload;
  }
  const card = page.getByRole('region', { name: 'Latest active dispute' });
  await card.getByText(disputeId, { exact: true }).waitFor();
  await card.getByText('Open', { exact: true }).waitFor();
  const served = await page.content();
  assert.equal(served.includes(description), false);
  assert.equal(served.includes(book.id), false);
  await card.screenshot({ path: resolve(artifacts, 'latest-dispute.png') });
  console.log(
    'PASS authorized browser sign-in, empty and loading states, then a live client-created dispute notice with reference and status only',
  );

  sql(
    `update public.disputes set status='under_review' where id=${q(disputeId)};`,
  );
  await page.reload();
  await card.getByText('Under review', { exact: true }).waitFor();
  sql(
    'revoke execute on function public.get_latest_dispute_notice() from authenticated;',
  );
  try {
    await page.reload();
    const error = page
      .getByRole('alert')
      .filter({ hasText: 'The workspace could not load' });
    await error.waitFor();
    assert.equal((await page.content()).includes(description), false);
    await error.screenshot({ path: resolve(artifacts, 'read-error.png') });
  } finally {
    sql(
      'grant execute on function public.get_latest_dispute_notice() to authenticated;',
    );
  }
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await card.getByText('Under review', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(origin + '/login');
  const denied = await rpc('get_latest_dispute_notice', {}, tokens.clientA);
  assert.equal(denied.status, 403);
  console.log(
    'PASS current dispute status, safe error and retry, sign-out and direct client read denial',
  );
} finally {
  await browser?.close();
  if (server.exitCode === null) server.kill();
  await exited;
}
