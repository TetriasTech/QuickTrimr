import assert from 'node:assert/strict';
import test from 'node:test';

import {
  monitoringBuild,
  scrubMonitoringError,
} from '../src/error-monitoring.ts';

const dsn =
  'https://0123456789abcdef0123456789abcdef@o123.ingest.us.sentry.io/456';
const revision = '0123456789abcdef0123456789abcdef01234567';
const build = monitoringBuild('mobile', dsn, 'development', revision);

test('monitoring needs a known deployment, hosted DSN and full build SHA', () => {
  assert.deepEqual(build, {
    dsn,
    environment: 'development',
    release: `quicktrimr-mobile@${revision}`,
  });
  assert.equal(
    monitoringBuild('admin', dsn, 'production', revision)?.release,
    `quicktrimr-admin@${revision}`,
  );
  assert.equal(monitoringBuild('mobile', dsn, 'demo', revision), undefined);
  assert.equal(
    monitoringBuild('mobile', dsn, 'development', 'latest'),
    undefined,
  );
  assert.equal(
    monitoringBuild(
      'mobile',
      dsn.replace('sentry.io', 'example.invalid'),
      'development',
      revision,
    ),
    undefined,
  );
});

test('only safe error fields survive, including matched map IDs and numeric positions', () => {
  const raw = '11 Fictional Terrace, pm_synthetic, Bearer synthetic-auth';
  const codeFile = `https://example.invalid/_next/static/${raw}.js`;
  const debugId = '09c38ca7-9538-450f-93a7-0df6a707e20e';
  const path = `app:///bundle-${debugId}.js`;
  const event = scrubMonitoringError(
    {
      request: { url: codeFile, data: raw },
      breadcrumbs: [{ message: raw }],
      user: { id: 'customer@example.invalid', email: raw, ip_address: raw },
      contexts: { sensitive: { value: raw } },
      extra: { sensitive: raw },
      sdkProcessingMetadata: { dynamicSamplingContext: { transaction: raw } },
      exception: {
        values: [
          {
            type: raw,
            value: raw,
            stacktrace: {
              frames: [
                {
                  filename: codeFile,
                  function: raw,
                  vars: { private: raw },
                  lineno: 1,
                  colno: 80,
                },
                { filename: `app:///${raw}.js`, lineno: 2 },
              ],
            },
          },
        ],
      },
      debug_meta: {
        images: [
          { type: 'sourcemap', code_file: codeFile, debug_id: debugId },
          { type: 'sourcemap', code_file: `app:///${raw}.js`, debug_id: raw },
          { type: 'elf', code_file: raw, debug_id: debugId },
        ],
      },
    },
    build,
  );

  assert.deepEqual(JSON.parse(JSON.stringify(event)), {
    environment: 'development',
    release: build.release,
    platform: 'javascript',
    exception: {
      values: [
        {
          type: 'Error',
          value: 'QuickTrimr application error',
          stacktrace: {
            frames: [
              {
                filename: path,
                abs_path: path,
                lineno: 1,
                colno: 80,
                in_app: true,
              },
            ],
          },
        },
      ],
    },
    debug_meta: {
      images: [{ type: 'sourcemap', code_file: path, debug_id: debugId }],
    },
  });
  assert.equal(scrubMonitoringError({ message: raw }, build), null);
});
