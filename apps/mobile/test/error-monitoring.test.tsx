import * as Sentry from '@sentry/react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { MobileErrorBoundary } from '../src/features/monitoring/error-boundary';
import {
  initializeMobileMonitoring,
  setMobileMonitoringUser,
} from '../src/lib/error-monitoring';

jest.mock('@sentry/react-native', () => ({
  init: jest.fn(),
  getClient: jest.fn(() => ({})),
  reactNativeErrorHandlersIntegration: jest.fn(),
  setUser: jest.fn(),
  captureException: jest.fn(),
}));

jest.mock('../src/lib/env', () => ({
  mobileEnv: {
    sentryDsn:
      'https://0123456789abcdef0123456789abcdef@o123.ingest.us.sentry.io/456',
    buildRevision: '0123456789abcdef0123456789abcdef01234567',
    appEnvironment: 'development',
  },
}));

test('starts JS-only monitoring and transmits an opaque user ID', () => {
  initializeMobileMonitoring();
  expect(Sentry.init).toHaveBeenCalledWith(
    expect.objectContaining({
      enableNative: false,
      enableNativeCrashHandling: false,
      sendDefaultPii: false,
      release: 'quicktrimr-mobile@0123456789abcdef0123456789abcdef01234567',
    }),
  );
  const userId = 'd8b4fa0a-037c-4772-bb93-51a9715eb51f';
  setMobileMonitoringUser(userId);
  expect(Sentry.setUser).toHaveBeenLastCalledWith({ id: userId });
  setMobileMonitoringUser(null);
  expect(Sentry.setUser).toHaveBeenLastCalledWith(null);
});

test('recovers the mobile screen without displaying the raw exception', async () => {
  const error = new Error('private raw error');
  const retry = jest.fn(async () => {});
  await render(<MobileErrorBoundary error={error} retry={retry} />);
  expect(screen.getByText('Could not load QuickTrimr.')).toBeOnTheScreen();
  expect(screen.queryByText(error.message)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(Sentry.captureException).toHaveBeenCalledWith(error);
  expect(retry).toHaveBeenCalledTimes(1);
});
