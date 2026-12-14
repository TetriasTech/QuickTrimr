import { execFileSync } from 'node:child_process';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { serverOnlyNames } from '../check-client-env.mjs';

import { privateCredentialKinds } from './mobile-credential-check.mjs';

const archivePattern = /\.(?:aab|apk|ipa)$/i;
const bundlePattern = /\.(?:bundle|jsbundle|js|hbc)$/i;
const unzipOptions = { maxBuffer: 100 * 1024 * 1024 };

async function* readBundlePayloads(path) {
  const info = await lstat(path);
  if (info.isDirectory()) {
    for (const entry of await readdir(path))
      yield* readBundlePayloads(resolve(path, entry));
  } else if (info.isFile() && archivePattern.test(path)) {
    const entries = execFileSync('unzip', ['-Z1', path], unzipOptions)
      .toString('utf8')
      .split(/\r?\n/);
    for (const entry of entries.filter((name) => bundlePattern.test(name)))
      yield execFileSync('unzip', ['-p', path, entry], unzipOptions);
  } else if (info.isFile() && bundlePattern.test(path)) {
    yield await readFile(path);
  }
}

export async function inspectMobileBundle(path, operatorEnv = {}) {
  let count = 0;
  const findings = new Set();
  for await (const payload of readBundlePayloads(resolve(path))) {
    if (!payload.length) continue;
    count += 1;
    const views = [
      payload.toString('latin1'),
      payload.toString('utf16le'),
      payload.subarray(1).toString('utf16le'),
    ];
    for (const text of views) {
      const upper = text.toUpperCase();
      for (const name of serverOnlyNames) {
        if (upper.includes(name)) findings.add(`Server-only name: ${name}`);
        const value = operatorEnv[name];
        if (value?.trim() && text.includes(value))
          findings.add(`Server-only value: ${name}`);
      }
      for (const kind of privateCredentialKinds(text)) findings.add(kind);
    }
  }
  if (!count) findings.add('No non-empty JavaScript or Hermes payload found');
  return { count, findings: [...findings] };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const paths = process.argv.slice(2);
    if (!paths.length) throw new Error('Expected a build path');
    for (const path of paths) {
      const { count, findings } = await inspectMobileBundle(path, process.env);
      for (const finding of findings) console.error(finding);
      console.log(
        `Mobile bundle inspection: ${findings.length ? 'FAIL' : 'PASS'} (${count} payloads)`,
      );
      if (findings.length) process.exitCode = 1;
    }
  } catch {
    console.error(
      'Mobile bundle inspection could not read the supplied build.',
    );
    process.exitCode = 1;
  }
}
