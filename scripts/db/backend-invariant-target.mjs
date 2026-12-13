import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';

import { localStatus } from './local-api.mjs';
import { projectId, root } from './local.mjs';
import { queryLocal } from './verify.mjs';

export const invariantProject = 'quicktrimr_backend_invariants';
export const invariantPort = 61321;
export const invariantWorkdir = process.env.QUICKTRIMR_INVARIANT_WORKDIR;

export function assertInvariantProject(workdir) {
  assert.match(basename(workdir), /^quicktrimr-invariants\.[A-Za-z0-9]+$/);
  const config = readFileSync(resolve(workdir, 'supabase/config.toml'), 'utf8');
  assert.match(config, /^project_id = "quicktrimr_backend_invariants"$/m);
  assert.match(config, /^port = 61321$/m);
  assert.match(config, /^port = 61322$/m);
}

export function invariantTarget() {
  assert.ok(
    invariantWorkdir,
    'Run pnpm test:backend to prepare the test project.',
  );
  assertInvariantProject(invariantWorkdir);
  return {
    workdir: invariantWorkdir,
    port: invariantPort,
    project: invariantProject,
  };
}

// The ticket-specific verifiers retain their documented standalone entry points.
export function verifierDatabase(
  standalone = { workdir: root, port: 55321, project: projectId },
) {
  const { workdir, port, project } = invariantWorkdir
    ? invariantTarget()
    : standalone;
  return {
    stack: localStatus({ workdir, port }),
    project,
    sql: (statement) => queryLocal(statement, project),
  };
}
