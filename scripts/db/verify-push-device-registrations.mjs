import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { apiJson, assertRawBody } from './api-test-helpers.mjs';
import { localStatus } from './local-api.mjs';

const status = localStatus();
const service = status.SERVICE_ROLE_KEY;
const fixtures = [];
const request = (path, token, body, method = 'POST', headers) =>
  apiJson(status, path, token, { method, body: JSON.stringify(body), headers });
const rpc = (name, token, body) => request(`/rest/v1/rpc/${name}`, token, body);
const register = (token, installation, expoToken) =>
  rpc('register_my_push_device', token, {
    p_installation_id: installation,
    p_expo_push_token: expoToken,
  });
const revoke = (token, installation) =>
  rpc('revoke_my_push_device', token, { p_installation_id: installation });
const list = (id, token = service) =>
  rpc('list_push_device_registrations', token, { p_user_id: id });
const invalidate = (revision, error, token = service) =>
  rpc('invalidate_push_device_registration', token, {
    p_revision: revision,
    p_provider_error: error,
  });

async function fixture(role) {
  const email = `push-${randomUUID()}@example.invalid`;
  const password = `Local-${randomUUID()}`;
  const created = await request('/auth/v1/admin/users', service, {
    email,
    password,
    email_confirm: true,
  });
  assert.equal(created.status, 200, 'Disposable account creation');
  const { id } = created.body;
  fixtures.push(id);
  if (role) {
    const profile = await request('/rest/v1/profiles', service, {
      id,
      role,
      verification_status: 'not_started',
    });
    assert.equal(profile.status, 201, 'Disposable role assignment');
  }
  const login = await request('/auth/v1/token?grant_type=password', undefined, {
    email,
    password,
  });
  assert.equal(login.status, 200, 'Disposable account login');
  return { id, token: login.body.access_token };
}

function expectVoid(response, label) {
  assertRawBody(response, { status: 204, body: null }, label);
}

const makeToken = () => `ExpoPushToken[synthetic-${randomUUID()}]`;

try {
  const customer = await fixture('client');
  const barber = await fixture('barber');
  const admin = await fixture('admin');
  const noProfile = await fixture(null);
  const installation = randomUUID();
  const firstToken = makeToken();
  const nextToken = makeToken();
  const attempts = [];

  // Exercise the real server recipient lookup with a deterministic Expo boundary.
  async function attemptSend(recipient, providerError) {
    const recipients = await list(recipient);
    assert.equal(recipients.status, 200);
    for (const registration of recipients.body) {
      attempts.push(registration.revision);
      if (providerError)
        expectVoid(
          await invalidate(registration.revision, providerError),
          'Provider result',
        );
    }
    return recipients.body.length;
  }

  assert.equal(
    (await register(undefined, installation, firstToken)).status,
    401,
  );
  assert.equal((await revoke(undefined, installation)).status, 401);
  assert.equal(
    (await register(admin.token, installation, firstToken)).status,
    403,
  );
  const malformed = await register(
    customer.token,
    installation,
    'invalid token',
  );
  assert.equal(malformed.status, 422);
  assert.equal(malformed.body.details, 'expoPushToken');
  expectVoid(
    await revoke(noProfile.token, randomUUID()),
    'Sign-out works without a resolved profile',
  );

  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    const invalidAccess = await request(
      '/rest/v1/push_device_registrations',
      barber.token,
      method === 'POST' || method === 'PATCH' ? {} : undefined,
      method,
      { 'accept-profile': 'private', 'content-profile': 'private' },
    );
    assert.equal(
      invalidAccess.status,
      406,
      `${method} rejects the private schema`,
    );
  }
  assert.equal((await list(customer.id, barber.token)).status, 403);

  const parallel = await Promise.all(
    Array.from({ length: 6 }, () =>
      register(customer.token, installation, firstToken),
    ),
  );
  parallel.forEach((result) => expectVoid(result, 'Parallel repeated bind'));
  const original = (await list(customer.id)).body;
  assert.equal(original.length, 1);
  assert.ok(
    original[0].expo_push_token === firstToken,
    'The expected token is selected',
  );
  assert.equal(
    (
      await invalidate(
        original[0].revision,
        'DeviceNotRegistered',
        barber.token,
      )
    ).status,
    403,
  );
  assert.equal(
    (await register(barber.token, installation, makeToken())).status,
    409,
  );
  assert.equal(
    (await register(barber.token, randomUUID(), firstToken)).status,
    409,
  );
  expectVoid(
    await revoke(admin.token, installation),
    'Revoke affects the caller session only',
  );
  assertRawBody(
    (await list(customer.id)).body,
    original,
    'Other account cannot change the registration',
  );

  expectVoid(
    await register(customer.token, installation, nextToken),
    'Rotate the token',
  );
  expectVoid(
    await invalidate(original[0].revision, 'DeviceNotRegistered'),
    'Ignore a late old receipt',
  );
  const rotated = (await list(customer.id)).body;
  assert.equal(rotated.length, 1);
  assert.ok(
    rotated[0].expo_push_token === nextToken,
    'The refreshed token is selected',
  );
  assert.notEqual(rotated[0].revision, original[0].revision);
  assert.equal(await attemptSend(customer.id, 'MessageRateExceeded'), 1);
  assert.equal(await attemptSend(customer.id, 'DeviceNotRegistered'), 1);
  assert.equal(await attemptSend(customer.id), 0);
  expectVoid(
    await register(customer.token, installation, nextToken),
    'Explicit registration can recover after invalidation',
  );

  for (let run = 0; run < 5; run++) {
    const concurrentInstallation = randomUUID();
    const token = makeToken();
    const [rotation, signOut] = await Promise.all([
      register(customer.token, concurrentInstallation, token),
      revoke(customer.token, concurrentInstallation),
    ]);
    assert.ok([204, 403].includes(rotation.status));
    expectVoid(signOut, 'Revoke completes under contention');
    assert.equal(
      (await register(customer.token, concurrentInstallation, token)).status,
      403,
    );
    assert.equal(
      (await list(customer.id)).body.length,
      1,
      'Racing registration is absent',
    );
  }

  expectVoid(
    await revoke(customer.token, installation),
    'Revoke current installation',
  );
  expectVoid(await revoke(customer.token, installation), 'Retry revoke');
  const before = attempts.length;
  assert.equal(
    await attemptSend(customer.id),
    0,
    'Post-revocation send has no destination',
  );
  assert.equal(
    attempts.length,
    before,
    'Provider receives no send after revocation',
  );
  assert.equal(
    (await register(customer.token, installation, nextToken)).status,
    403,
    'Stale session cannot restore its binding',
  );
  await request('/auth/v1/logout?scope=local', customer.token);
  assert.equal(
    (await register(customer.token, randomUUID(), makeToken())).status,
    403,
    'Revoked Auth session cannot register',
  );
  expectVoid(
    await register(barber.token, installation, nextToken),
    'Next account can register this device',
  );
  assert.equal(
    await attemptSend(customer.id),
    0,
    'Previous account stays unsubscribed',
  );
  assert.equal(
    await attemptSend(barber.id),
    1,
    'Next account receives its own pushes',
  );

  const audit = await apiJson(
    status,
    `/rest/v1/audit_logs?entity_id=eq.${installation}&select=action,previous_value,new_value,metadata`,
    service,
  );
  assert.equal(audit.status, 200);
  assert.ok(audit.body.some((row) => row.action === 'push.device_invalidated'));
  assert.ok(
    audit.body.every(
      (row) => !row.previous_value && !row.new_value && !row.metadata,
    ),
  );
  console.log(
    'PASS: authenticated registration, private API denials, role and field checks, duplicate and refresh handling, provider invalidation, five real revoke races, and blocked send after sign-out.',
  );
} finally {
  await Promise.all(
    fixtures.map(async (id) => {
      const archived = await request(
        `/auth/v1/admin/users/${id}`,
        service,
        { should_soft_delete: true },
        'DELETE',
      );
      assert.equal(archived.status, 200, 'Archive disposable local account');
    }),
  );
}
