import { resolve } from 'node:path';

import { withSentryConfig } from '@sentry/nextjs/config';

import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  transpilePackages: [
    '@quicktrimr/shared',
    '@quicktrimr/domain',
    '@quicktrimr/validation',
    '@quicktrimr/ui',
  ],
  turbopack: { root: resolve(import.meta.dirname, '../..') },
  outputFileTracingRoot: resolve(import.meta.dirname, '../..'),
};

export default withSentryConfig(nextConfig, {
  silent: true,
  telemetry: false,
  sourcemaps: { deleteSourcemapsAfterUpload: true },
  release: { inject: false, create: false, finalize: false },
});
