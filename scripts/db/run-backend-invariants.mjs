import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import {
  assertInvariantProject,
  invariantPort,
  invariantProject,
} from './backend-invariant-target.mjs';
import { root } from './local.mjs';
import { queryLocal } from './verify.mjs';

const adminSmoke = process.argv[2] === '--admin-smoke';
assert.equal(process.argv.length, adminSmoke ? 3 : 2);
const cli = join(root, 'node_modules/.bin/supabase');
// The CLI must never inherit credentials or environment files from the app.
const env = Object.fromEntries(
  [
    'PATH',
    'HOME',
    'USER',
    'CI',
    'TMPDIR',
    'DOCKER_HOST',
    'DOCKER_CONTEXT',
    'DOCKER_CONFIG',
  ]
    .filter((name) => process.env[name] !== undefined)
    .map((name) => [name, process.env[name]]),
);
const services = [
  'studio',
  'postgres-meta',
  'mailpit',
  'logflare',
  'vector',
  'imgproxy',
  'realtime',
  'edge-runtime',
];
const projectFilter = 'label=com.supabase.cli.project=' + invariantProject;
const existing = spawnSync('docker', ['ps', '-aq', '--filter', projectFilter], {
  encoding: 'utf8',
  env,
});
assert.equal(existing.status, 0, 'A running Docker engine is required.');
assert.equal(
  existing.stdout.trim(),
  '',
  'Another backend verification project is already running.',
);

const workdir = mkdtempSync(join(tmpdir(), 'quicktrimr-invariants.'));
const lock = join(tmpdir(), 'quicktrimr-backend-invariants.lock');
let locked = false;
const fixtureEnv = join(workdir, 'test-providers.env');
const childEnv = { ...env, QUICKTRIMR_INVARIANT_WORKDIR: workdir };
const filter = (source) =>
  !['node_modules', '.temp', '.branches'].includes(basename(source)) &&
  !basename(source).startsWith('.env');
let edge;
let testProcess;
let interrupted = false;
const stop = () => {
  interrupted = true;
  testProcess?.kill();
  edge?.kill();
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

function supabase(args, quiet = false) {
  const result = spawnSync(cli, [...args, '--workdir', workdir], {
    cwd: root,
    env,
    // Supabase's successful startup output includes disposable credentials.
    stdio: quiet
      ? ['ignore', 'ignore', 'ignore']
      : ['ignore', 'ignore', 'inherit'],
  });
  assert.equal(
    result.status,
    0,
    `Supabase ${args[0]} failed in the disposable verification project.`,
  );
}

function runNode(name, ...args) {
  return new Promise((resolve, reject) => {
    testProcess = spawn(process.execPath, [name, ...args], {
      cwd: root,
      env: childEnv,
      stdio: 'inherit',
    });
    testProcess.once('error', reject);
    testProcess.once('exit', (code) => {
      testProcess = undefined;
      if (code === 0) resolve();
      else reject(new Error(name + ' failed.'));
    });
  });
}

let startAttempted = false;
try {
  mkdirSync(lock);
  locked = true;
  mkdirSync(join(workdir, 'supabase'));
  for (const part of ['migrations', 'functions', 'templates'])
    cpSync(join(root, 'supabase', part), join(workdir, 'supabase', part), {
      recursive: true,
      filter,
    });
  for (const part of ['domain', 'shared', 'validation'])
    cpSync(join(root, 'packages', part), join(workdir, 'packages', part), {
      recursive: true,
      filter,
    });
  const config = readFileSync(join(root, 'supabase/config.toml'), 'utf8')
    .replace(
      /^project_id = "quicktrimr"$/m,
      `project_id = "${invariantProject}"`,
    )
    .replace(/5532([0-4])/g, '6132$1')
    .replace('inspector_port = 8084', 'inspector_port = 6184')
    .replace('[db.seed]\nenabled = true', '[db.seed]\nenabled = false');
  writeFileSync(join(workdir, 'supabase/config.toml'), config);
  assertInvariantProject(workdir);
  assert.match(config, /^\[db\.seed\]\nenabled = false$/m);
  if (adminSmoke)
    copyFileSync(
      join(root, 'scripts/db/fixtures/admin-smoke-resolution.ts.txt'),
      join(workdir, 'supabase/functions/admin-resolve-dispute/index.ts'),
    );
  writeFileSync(
    fixtureEnv,
    [
      'STRIPE_SECRET_KEY=sk_test_QuickTrimrFixtureOnly',
      'STRIPE_CONNECT_SANDBOX_ACCOUNT_ID=acct_QuickTrimrFixtureOnly',
      'STRIPE_WEBHOOK_SECRET=whsec_QuickTrimrFixtureOnly',
      '',
    ].join('\n'),
    { mode: 0o600 },
  );

  console.log('Starting disposable Supabase with the repository migrations.');
  startAttempted = true;
  supabase(['start', '-x', services.join(',')]);
  edge = spawn(
    cli,
    ['functions', 'serve', '--workdir', workdir, '--env-file', fixtureEnv],
    {
      cwd: root,
      env,
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  const expires = performance.now() + 90_000;
  let ready = false;
  while (
    !interrupted &&
    edge.exitCode === null &&
    performance.now() < expires
  ) {
    try {
      // The known protected route returns 401 from the running controller.
      const response = await fetch(
        `http://127.0.0.1:${invariantPort}/functions/v1/expire-booking-request`,
        {
          method: 'POST',
          body: '{}',
          signal: AbortSignal.timeout(5000),
          redirect: 'error',
        },
      );
      if (response.status === 401) {
        await response.body?.cancel();
        ready = true;
        break;
      }
      await response.body?.cancel();
    } catch {
      // Kong may be ready before Edge Runtime finishes initialisation.
    }
    await delay(500);
  }
  assert.ok(ready, 'Disposable Edge Runtime did not become ready.');

  if (adminSmoke) await runNode('scripts/db/verify-admin-smoke.mjs');
  else await verifyBackend();
} finally {
  edge?.kill();
  try {
    if (startAttempted) supabase(['stop', '--no-backup'], true);
  } finally {
    rmSync(workdir, { recursive: true, force: true });
    if (locked) rmSync(lock, { recursive: true, force: true });
  }
}

async function verifyBackend() {
  for (const operation of ['booking-request-expiry', 'booking-auto-completion'])
    queryLocal(
      readFileSync(
        join(root, 'supabase/operations', operation + '.sql'),
        'utf8',
      ),
      invariantProject,
    );
  queryLocal(
    "select cron.alter_job(jobid, active=>false) from cron.job where jobname like 'quicktrimr.auto_completion.%';",
    invariantProject,
  );

  // Run the payout cut-off verifier on an empty payout ledger. The recovery
  // verifier resumes a separate obligation using a simulated Stripe provider.
  for (const [script, ...args] of [
    ['scripts/db/verify-payout-queue.mjs'],
    ['scripts/payouts/verify-recovery.mjs'],
    ['scripts/db/verify-request-acceptance.mjs', '--with-decline'],
    ['scripts/request-expiry/verify.mjs'],
    ['scripts/db/verify-client-completion.mjs'],
    ['scripts/auto-completion/verify.mjs'],
    ['scripts/reliability/verify.mjs'],
    ['scripts/db/verify-payment-invariants.mjs'],
    ['scripts/db/verify-refund-invariants.mjs'],
    ['scripts/db/verify-backend-access.mjs'],
  ]) {
    assert.ok(!interrupted, 'Backend verification interrupted.');
    console.log('\n' + script);
    await runNode(script, ...args);
  }
}
