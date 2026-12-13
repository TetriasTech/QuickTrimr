import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import {
  invariantTarget,
  invariantWorkdir,
} from '../db/backend-invariant-target.mjs';
import { localStatus } from '../db/local-api.mjs';

function reliabilityTarget() {
  const project = 'quicktrimr_reliability_test';
  const workdir = process.env.QUICKTRIMR_RELIABILITY_TEST_DIR;
  assert.ok(
    workdir,
    'Set QUICKTRIMR_RELIABILITY_TEST_DIR to the disposable test stack.',
  );
  const config = readFileSync(resolve(workdir, 'supabase/config.toml'), 'utf8');
  assert.match(config, /^project_id = "quicktrimr_reliability_test"$/m);
  assert.match(config, /^port = 58321$/m);
  assert.match(config, /^port = 58322$/m);
  return { workdir, port: 58321, project };
}

const target = invariantWorkdir ? invariantTarget() : reliabilityTarget();
const container = 'supabase_db_' + target.project;

const sqlArgs = [
  'exec',
  container,
  'psql',
  '-X',
  '-U',
  'postgres',
  '-d',
  'postgres',
  '-Atq',
  '-v',
  'ON_ERROR_STOP=1',
  '-c',
];

export function query(sql) {
  return execFileSync('docker', [...sqlArgs, sql], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

export async function parallelQuery(sql) {
  const result = await promisify(execFile)('docker', [...sqlArgs, sql], {
    encoding: 'utf8',
    timeout: 15_000,
  });
  return result.stdout.trim();
}

export function localReliabilityStatus() {
  return localStatus(target);
}
