// @vitest-environment jsdom

import * as Sentry from '@sentry/nextjs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { adminMonitoringOptions } from '@/lib/error-monitoring';

import ErrorBoundary from '../app/error';

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

afterEach(async () => {
  cleanup();
  await Sentry.close();
  vi.unstubAllEnvs();
});

it('sends a scrubbed error envelope with the build release and opaque user', async () => {
  const dsn =
    'https://0123456789abcdef0123456789abcdef@o123.ingest.us.sentry.io/456';
  const revision = '0123456789abcdef0123456789abcdef01234567';
  const userId = 'd8b4fa0a-037c-4772-bb93-51a9715eb51f';
  const privateText =
    '11 Fictional Terrace, pm_synthetic, Bearer synthetic-auth';
  const envelopes: string[] = [];
  vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', dsn);
  vi.stubEnv('NEXT_PUBLIC_BUILD_REVISION', revision);
  vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'development');
  expect(adminMonitoringOptions()).toBeDefined();
  Sentry.init({
    ...adminMonitoringOptions(),
    enableOpenTelemetrySetup: false,
    transport: () => ({
      send: async (envelope: unknown) => {
        envelopes.push(JSON.stringify(envelope));
        return { statusCode: 200 };
      },
      flush: async () => true,
    }),
  });
  Sentry.withScope((scope) => {
    scope.setUser({ id: userId, email: 'synthetic@example.invalid' });
    scope.setExtra('sensitive', privateText);
    scope.addAttachment({ filename: 'sensitive.txt', data: privateText });
    Sentry.captureException(new Error(privateText));
  });
  await Sentry.flush(2000);
  expect(envelopes).toHaveLength(1);
  expect(envelopes[0]).toContain('QuickTrimr application error');
  expect(envelopes[0]).toContain(`quicktrimr-admin@${revision}`);
  expect(envelopes[0]).toContain(`"user":{"id":"${userId}"}`);
  for (const value of [
    'Fictional Terrace',
    'pm_synthetic',
    'synthetic-auth',
    'synthetic@example.invalid',
    'sensitive.txt',
  ]) {
    expect(envelopes[0]).not.toContain(value);
  }
});

it('recovers the admin screen without displaying the raw exception', () => {
  const reset = vi.fn();
  render(
    <ErrorBoundary error={new Error('private raw error')} reset={reset} />,
  );
  expect(screen.getByText('The workspace could not load')).toBeTruthy();
  expect(screen.queryByText('private raw error')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(refresh).toHaveBeenCalledOnce();
  expect(reset).toHaveBeenCalledOnce();
});
