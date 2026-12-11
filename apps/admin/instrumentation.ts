import * as Sentry from '@sentry/nextjs';

import { adminMonitoringOptions } from './src/lib/error-monitoring';

export function register() {
  const options = adminMonitoringOptions();
  if (options) Sentry.init({ ...options, enableOpenTelemetrySetup: false });
}

export async function onRequestError(error: unknown) {
  const client = Sentry.getClient();
  if (!client) return;
  Sentry.captureException(error);
  await client.flush(2000);
}
