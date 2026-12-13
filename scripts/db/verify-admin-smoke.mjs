import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';

import { apiJson } from './api-test-helpers.mjs';
import {
  invariantTarget,
  verifierDatabase,
} from './backend-invariant-target.mjs';
import { sqlValue as q } from './core-fixtures.mjs';
import { root } from './local.mjs';
import { buildSeed, renderSeed, seedId, seedPath } from './seed-data.mjs';

const { workdir } = invariantTarget();
const { stack, sql } = verifierDatabase();
const seed = readFileSync(seedPath, 'utf8');
assert.equal(seed === renderSeed(), true, 'Committed foundation seed drifted.');
sql(seed);

const foundation = buildSeed();
const barberId = seedId('user/barber/verified');
const customerId = foundation.clients[0];
const accounts = {};
let adminId;
for (const role of ['admin', 'client', 'barber']) {
  const credentials = {
    email: `smoke-${role}@example.invalid`,
    password: randomUUID() + randomUUID(),
  };
  const result = await apiJson(
    stack,
    '/auth/v1/admin/users',
    stack.SERVICE_ROLE_KEY,
    {
      method: 'POST',
      body: JSON.stringify({ ...credentials, email_confirm: true }),
    },
  );
  assert.equal(
    result.status,
    200,
    'Create the synthetic ' + role + ' account.',
  );
  const id = result.body.id;
  assert.match(id, /^[a-f0-9-]{36}$/);
  sql(`insert into public.profiles(id,role,verification_status)
    values(${q(id)},${q(role)},'not_started');`);
  if (role === 'admin') adminId = id;
  accounts[role] = credentials;
}

const bookingId = seedId('booking/disputed');
const disputeId = seedId('dispute/disputed');
const paymentId = seedId('payment/disputed');
const reason = 'Synthetic report visible only in the admin workspace';
const barberName = 'Seeded Smoke Barber';
const customerName = 'Seeded Smoke Customer';
// Give the seeded marketplace dispute verified synthetic payment facts. An
// actual Stripe dispute would block settlement and is a separate workflow.
sql(`begin;
  update public.client_profiles set display_name=${q(customerName)} where id=${q(customerId)};
  update public.barber_profiles set display_name=${q(barberName)} where id=${q(barberId)};
  update public.disputes set reason_category='service_issue',description=${q(reason)}
    where id=${q(disputeId)};
  update public.payments p set status='captured',booking_request_id=b.request_id,created_at=statement_timestamp(),
    commission_cents=b.commission_cents,barber_net_cents=b.barber_net_cents,
    stripe_payment_intent_id='pi_AdminSmokeOnly',stripe_charge_id='ch_AdminSmokeOnly',
    stripe_balance_transaction_id='txn_AdminSmokeOnly',processing_fee_cents=107
    from public.bookings b where b.id=${q(bookingId)} and p.id=${q(paymentId)};
  insert into private.payment_capture_events(payment_id,booking_id,outcome)
    values(${q(paymentId)},${q(bookingId)},'captured');
commit;`);
const fixtures = join(workdir, 'admin-smoke-fixtures.json');
writeFileSync(
  fixtures,
  JSON.stringify({
    accounts,
    adminId,
    barberId,
    bookingId,
    disputeId,
    paymentId,
    reason,
    barberName,
    customerName,
  }),
  { mode: 0o600 },
);

const admin = join(root, 'apps/admin');
const copy = join(workdir, 'apps/admin');
const excluded = new Set([
  'node_modules',
  '.next',
  '.turbo',
  'test-results',
  'playwright-report',
  'tsconfig.tsbuildinfo',
]);
mkdirSync(join(workdir, 'apps'));
cpSync(admin, copy, {
  recursive: true,
  filter: (path) =>
    !excluded.has(basename(path)) && !basename(path).startsWith('.env'),
});
for (const file of ['package.json', 'tsconfig.base.json'])
  cpSync(join(root, file), join(workdir, file));
symlinkSync(join(admin, 'node_modules'), join(copy, 'node_modules'), 'dir');
symlinkSync(join(root, 'node_modules'), join(workdir, 'node_modules'), 'dir');
symlinkSync(join(root, 'packages/ui'), join(workdir, 'packages/ui'), 'dir');

const env = {
  ...process.env,
  NEXT_TELEMETRY_DISABLED: '1',
  NEXT_PUBLIC_APP_ENV: 'development',
  NEXT_PUBLIC_SUPABASE_URL: stack.API_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: stack.ANON_KEY,
  QUICKTRIMR_ADMIN_SMOKE_APP: copy,
  QUICKTRIMR_ADMIN_SMOKE_FIXTURES: fixtures,
};
const requireAdmin = createRequire(join(admin, 'package.json'));
execFileSync(
  process.execPath,
  [requireAdmin.resolve('next/dist/bin/next'), 'build', '--webpack'],
  {
    cwd: copy,
    env,
    stdio: 'inherit',
  },
);
execFileSync(
  process.execPath,
  [
    requireAdmin.resolve('@playwright/test/cli'),
    'test',
    '--config',
    join(root, 'scripts/qa/admin-smoke.config.mjs'),
  ],
  {
    cwd: admin,
    env,
    stdio: 'inherit',
  },
);
