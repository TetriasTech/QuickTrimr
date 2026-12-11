import * as Sentry from '@sentry/nextjs';

import { adminMonitoringOptions } from './src/lib/error-monitoring';

const options = adminMonitoringOptions();
if (options) {
  Sentry.init({
    ...options,
    integrations: [Sentry.globalHandlersIntegration()],
  });
}
