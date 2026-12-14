import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { serverOnlyNames } from '../check-client-env.mjs';

import {
  jwtClaims,
  privateCredentialKinds,
} from './mobile-credential-check.mjs';

const template = readFileSync(
  new URL('../../apps/mobile/.env.example', import.meta.url),
  'utf8',
);
const publicNames = new Set(
  [...template.matchAll(/^(EXPO_PUBLIC_[A-Z_]+)=/gm)].map(([, name]) => name),
);
const stagingOrigin = 'https://ohxiovnnsmbrrjyatjdf.supabase.co';
const profiles = ['development', 'staging', 'production'];
const mapsKeyByPlatform = new Map([
  ['ios', 'EXPO_PUBLIC_GOOGLE_MAPS_IOS_API_KEY'],
  ['android', 'EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY'],
]);

export function checkMobileBuildEnv(env) {
  const profile = env.EAS_BUILD_PROFILE;
  if (!profiles.includes(profile))
    return ['Expected a QuickTrimr build profile'];
  const mapsKeyName = mapsKeyByPlatform.get(env.EAS_BUILD_PLATFORM);
  if (!mapsKeyName) return ['Expected an iOS or Android build platform'];

  const problems = [];
  if (env.EXPO_PUBLIC_APP_ENV !== profile)
    problems.push('EXPO_PUBLIC_APP_ENV must match the build profile');

  for (const [name, value] of Object.entries(env)) {
    if (serverOnlyNames.some((secret) => name.toUpperCase().includes(secret)))
      problems.push('Server-only configuration is present in the mobile build');
    if (!name.startsWith('EXPO_PUBLIC_')) continue;
    if (!publicNames.has(name)) problems.push('Unknown Expo public variable');
    if (privateCredentialKinds(value).length)
      problems.push(`${name} contains a private credential`);
  }

  for (const name of [
    'EXPO_PUBLIC_SUPABASE_URL',
    'EXPO_PUBLIC_SUPABASE_ANON_KEY',
    mapsKeyName,
  ]) {
    if (!env[name]?.trim()) problems.push(`Missing ${name}`);
  }

  const supabaseUrl = URL.parse(env.EXPO_PUBLIC_SUPABASE_URL ?? '');
  if (
    !supabaseUrl ||
    !['http:', 'https:'].includes(supabaseUrl.protocol) ||
    supabaseUrl.username ||
    supabaseUrl.password
  ) {
    problems.push('Expected a Supabase HTTP or HTTPS URL without credentials');
  } else if (profile === 'staging' && supabaseUrl.origin !== stagingOrigin) {
    problems.push('Staging must use the approved staging Supabase project');
  } else if (profile !== 'staging' && supabaseUrl.origin === stagingOrigin) {
    problems.push('The staging Supabase project requires the staging profile');
  } else if (profile === 'production' && supabaseUrl.protocol !== 'https:') {
    problems.push('Production Supabase requires HTTPS');
  }

  const anonKey = env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
  const claims = jwtClaims(anonKey);
  if (!anonKey.startsWith('sb_publishable_') && claims?.role !== 'anon')
    problems.push('Expected a public Supabase client key');
  if (
    claims?.ref &&
    supabaseUrl?.hostname.endsWith('.supabase.co') &&
    supabaseUrl.hostname !== `${claims.ref}.supabase.co`
  )
    problems.push('Supabase client key must match the selected project');

  const stripeKey = env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? '';
  if (profile === 'production') {
    if (!/^pk_live_[A-Za-z0-9]+$/.test(stripeKey))
      problems.push('Production requires a Stripe live publishable key');
  } else if (
    (stripeKey || profile === 'staging') &&
    !/^pk_test_[A-Za-z0-9]+$/.test(stripeKey)
  ) {
    problems.push(
      'Development and staging payments require a Stripe test publishable key',
    );
  }

  return [...new Set(problems)];
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const problems = checkMobileBuildEnv(process.env);
  for (const problem of problems) console.error(problem);
  if (problems.length) process.exitCode = 1;
  else console.log('Mobile build environment: PASS');
}
