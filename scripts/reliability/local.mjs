import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import { root } from '../db/local.mjs';

const project = 'quicktrimr_reliability_test';
const container = 'supabase_db_' + project;
const workdir = process.env.QUICKTRIMR_RELIABILITY_TEST_DIR;
assert.ok(
  workdir,
  'Set QUICKTRIMR_RELIABILITY_TEST_DIR to the disposable test stack.',
);
const config = readFileSync(resolve(workdir, 'supabase/config.toml'), 'utf8');
assert.match(config, new RegExp(`^project_id = "${project}"$`, 'm'));
assert.match(config, /^port = 58321$/m);
assert.match(config, /^port = 58322$/m);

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
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('SUPABASE_')),
  );
  const status = JSON.parse(
    execFileSync(
      resolve(root, 'node_modules/.bin/supabase'),
      ['status', '--workdir', workdir, '--output', 'json'],
      { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] },
    ),
  );
  assert.equal(status.API_URL, 'http://127.0.0.1:58321');
  return status;
}
