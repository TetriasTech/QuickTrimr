import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const mobileRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const requiredRoutes = [
  'app/_layout.tsx',
  'app/(auth)/_layout.tsx',
  'app/(auth)/index.tsx',
  'app/(auth)/state-foundations.tsx',
  'app/(auth)/ui-primitives.tsx',
  'app/(client)/_layout.tsx',
  'app/(client)/(tabs)/_layout.tsx',
  'app/(client)/(tabs)/index.tsx',
  'app/(client)/(tabs)/bookings.tsx',
  'app/(client)/(tabs)/profile.tsx',
  'app/(client)/edit-profile.tsx',
  'app/(barber)/_layout.tsx',
  'app/(barber)/(tabs)/_layout.tsx',
  'app/(barber)/(tabs)/index.tsx',
  'app/(barber)/(tabs)/request-inbox.tsx',
  'app/(barber)/(tabs)/bookings.tsx',
  'app/(barber)/(tabs)/profile.tsx',
  'app/(barber)/edit-profile.tsx',
  'app/(modals)/_layout.tsx',
  'app/(modals)/shell-info.tsx',
  'app/onboarding.tsx',
  'app/barber-services.tsx',
];

test('every required Expo Router shell route exists and has a default export', async () => {
  for (const route of requiredRoutes) {
    const source = await readFile(resolve(mobileRoot, route), 'utf8');
    assert.match(source, /export default function/, route);
  }
});

test('the root navigator protects every journey with typed route access', async () => {
  const source = await readFile(resolve(mobileRoot, 'app/_layout.tsx'), 'utf8');

  for (const group of ['(auth)', '(client)', '(barber)', '(modals)']) {
    assert.equal(source.includes(`name="${group}"`), true, group);
  }
  assert.match(source, /name=["']onboarding["']/);
  assert.match(source, /guard={access\.connect}/);
  assert.match(source, /name="connect"/);
  assert.match(source, /guard={access\.services}/);
  assert.match(source, /name="barber-services"/);
  assert.match(source, /guard={access\.availability}/);
  assert.match(source, /name="available-now"/);
  assert.equal((source.match(/<Stack\.Protected /g) ?? []).length, 8);
});

test('the Metro resolution probe imports all four shared workspace packages', async () => {
  const source = await readFile(
    resolve(mobileRoot, 'src/workspace-contract.ts'),
    'utf8',
  );

  for (const packageName of [
    '@quicktrimr/shared',
    '@quicktrimr/domain',
    '@quicktrimr/validation',
    '@quicktrimr/ui',
  ]) {
    assert.match(
      source,
      new RegExp(`from ["']${packageName}["']`),
      packageName,
    );
  }
});

test('the mobile shell uses the ADR-003 state libraries and no out-of-scope alternatives', async () => {
  const manifest = JSON.parse(
    await readFile(resolve(mobileRoot, 'package.json'), 'utf8'),
  );
  const dependencies = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
  };

  for (const required of [
    '@hookform/resolvers',
    '@tanstack/react-query',
    'react-hook-form',
    'zustand',
  ]) {
    assert.equal(required in dependencies, true, required);
  }

  for (const outOfScope of [
    'redux',
    '@reduxjs/toolkit',
    'expo-notifications',
  ]) {
    assert.equal(outOfScope in dependencies, false, outOfScope);
  }
});
