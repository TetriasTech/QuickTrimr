import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { checkMobileBuildEnv } from './check-mobile-build-env.mjs';
import { inspectMobileBundle } from './inspect-mobile-bundle.mjs';

const stagingUrl = 'https://ohxiovnnsmbrrjyatjdf.supabase.co';
const makeJwt = (role, ref) =>
  `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role, ref })).toString('base64url')}.fixture`;

test('EAS selects separate environment stores and iOS staging uses store distribution', async () => {
  const eas = JSON.parse(
    await readFile(
      new URL('../../apps/mobile/eas.json', import.meta.url),
      'utf8',
    ),
  );
  const root = JSON.parse(
    await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
  );
  assert.equal(`pnpm@${eas.build.base.pnpm}`, root.packageManager);
  assert.equal(eas.build.base.env.EXPO_NO_DOTENV, '1');
  assert.equal(eas.cli.requireCommit, true);
  assert.equal(eas.build.development.distribution, 'internal');
  assert.equal(eas.build.development.developmentClient, true);
  assert.equal(eas.build.staging.distribution, 'store');
  assert.equal(eas.build.staging.android.buildType, 'apk');
  assert.equal(eas.build.production.distribution, 'store');
  assert.equal(
    eas.submit.staging.ios.bundleIdentifier,
    'com.quicktrimr.staging',
  );
  for (const [profile, environment] of [
    ['development', 'development'],
    ['staging', 'preview'],
    ['production', 'production'],
  ]) {
    const config = eas.build[profile];
    assert.equal(config.extends, 'base');
    assert.equal(config.environment, environment);
    assert.deepEqual(config.env, { EXPO_PUBLIC_APP_ENV: profile });
  }
});

function stageBuildEnv() {
  return {
    EAS_BUILD_PROFILE: 'staging',
    EAS_BUILD_PLATFORM: 'ios',
    EXPO_PUBLIC_APP_ENV: 'staging',
    EXPO_PUBLIC_SUPABASE_URL: stagingUrl,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: makeJwt('anon'),
    EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY: 'android-public-maps-fixture',
    EXPO_PUBLIC_GOOGLE_MAPS_IOS_API_KEY: 'ios-public-maps-fixture',
    EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_PublicFixture',
  };
}

test('build preflight rejects mixed targets and private inputs without reflecting them', () => {
  const stage = stageBuildEnv();
  assert.deepEqual(checkMobileBuildEnv(stage), []);
  assert.ok(
    checkMobileBuildEnv({
      ...stage,
      EXPO_PUBLIC_SUPABASE_ANON_KEY: makeJwt('anon', 'another-project'),
    }).includes('Supabase client key must match the selected project'),
  );
  assert.deepEqual(
    checkMobileBuildEnv({
      ...stage,
      EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY: '',
    }),
    [],
  );
  assert.notDeepEqual(
    checkMobileBuildEnv({
      ...stage,
      EAS_BUILD_PLATFORM: 'android',
      EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY: '',
    }),
    [],
  );

  const dev = {
    ...stage,
    EAS_BUILD_PROFILE: 'development',
    EXPO_PUBLIC_APP_ENV: 'development',
    EXPO_PUBLIC_SUPABASE_URL: 'http://192.0.2.3:54321',
    EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: '',
  };
  assert.deepEqual(checkMobileBuildEnv(dev), []);
  assert.notDeepEqual(
    checkMobileBuildEnv({
      ...stage,
      EXPO_PUBLIC_SUPABASE_URL: dev.EXPO_PUBLIC_SUPABASE_URL,
    }),
    [],
  );

  const production = {
    ...stage,
    EAS_BUILD_PROFILE: 'production',
    EXPO_PUBLIC_APP_ENV: 'production',
    EXPO_PUBLIC_SUPABASE_URL: 'https://production.example.invalid',
    EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_live_PublicFixture',
  };
  assert.deepEqual(checkMobileBuildEnv(production), []);
  assert.notDeepEqual(
    checkMobileBuildEnv({
      ...production,
      EXPO_PUBLIC_SUPABASE_URL: stagingUrl,
    }),
    [],
  );
  assert.notDeepEqual(
    checkMobileBuildEnv({
      ...production,
      EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: '',
    }),
    [],
  );
  assert.notDeepEqual(
    checkMobileBuildEnv({
      ...stage,
      EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY:
        production.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY,
    }),
    [],
  );
  assert.notDeepEqual(
    checkMobileBuildEnv({ ...stage, EXPO_PUBLIC_APP_ENV: 'production' }),
    [],
  );

  const privateStripeFixture = 'sk_test_PrivateFixture';
  const findings = checkMobileBuildEnv({
    ...stage,
    STRIPE_SECRET_KEY: privateStripeFixture,
    EXPO_PUBLIC_GOOGLE_MAPS_IOS_API_KEY: privateStripeFixture,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: makeJwt('service_role'),
    EXPO_PUBLIC_UNKNOWN: 'ignore me',
  });
  assert.equal(findings.length, 5);
  assert.ok(findings.every((entry) => !entry.includes(privateStripeFixture)));
});

test('bundle inspection opens an archive, fails on empty inputs and detects embedded credentials', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'quicktrimr-mobile-bundle-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  assert.deepEqual((await inspectMobileBundle(directory)).findings, [
    'No non-empty JavaScript or Hermes payload found',
  ]);

  const bundle = join(directory, 'main.jsbundle');
  const archive = join(directory, 'staging.ipa');
  await writeFile(
    bundle,
    `const auth = '${makeJwt('anon')}'; const stripe = 'pk_test_PublicFixture';`,
  );
  execFileSync('zip', ['-q', '-j', archive, bundle]);
  assert.deepEqual(await inspectMobileBundle(archive), {
    count: 1,
    findings: [],
  });

  const routesKey = 'routes-opaque-server-canary';
  await writeFile(
    bundle,
    Buffer.concat([
      Buffer.from(
        'SUPABASE_SERVICE_ROLE_KEY sk_test_PrivateFixture whsec_PrivateFixture ' +
          makeJwt('service_role'),
      ),
      Buffer.from(routesKey, 'utf16le'),
    ]),
  );
  const result = await inspectMobileBundle(bundle, {
    GOOGLE_MAPS_SERVER_API_KEY: routesKey,
  });
  assert.equal(result.count, 1);
  assert.deepEqual(
    new Set(result.findings),
    new Set([
      'Server-only name: SUPABASE_SERVICE_ROLE_KEY',
      'Stripe API credential',
      'Stripe signing secret',
      'Supabase service-role JWT',
      'Server-only value: GOOGLE_MAPS_SERVER_API_KEY',
    ]),
  );
});
