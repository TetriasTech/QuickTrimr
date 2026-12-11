import {
  monitoringBuild,
  monitoringIdentity,
  scrubMonitoringError,
} from '@quicktrimr/shared';
import * as Sentry from '@sentry/react-native';

import { mobileEnv } from './env';

export function initializeMobileMonitoring() {
  try {
    const build = monitoringBuild(
      'mobile',
      mobileEnv.sentryDsn,
      mobileEnv.appEnvironment,
      mobileEnv.buildRevision,
    );
    if (!build) return;

    Sentry.init({
      ...build,
      defaultIntegrations: false,
      integrations: [Sentry.reactNativeErrorHandlersIntegration()],
      enableNative: false,
      enableNativeCrashHandling: false,
      enableAutoSessionTracking: false,
      enableLogs: false,
      sendDefaultPii: false,
      sendClientReports: false,
      maxBreadcrumbs: 0,
      beforeSend: (event, hint) => {
        hint.attachments = [];
        return scrubMonitoringError(event, build);
      },
    });
  } catch {
    // Monitoring must never block app launch. Local builds can omit the DSN.
  }
}

export function setMobileMonitoringUser(userId: string | null | undefined) {
  if (Sentry.getClient()) Sentry.setUser(monitoringIdentity(userId));
}

export function reportMobileError(error: Error) {
  if (Sentry.getClient()) Sentry.captureException(error);
}
