import { monitoringBuild, scrubMonitoringError } from '@quicktrimr/shared';

import { adminEnv } from './env';

import type { ErrorEvent, EventHint } from '@sentry/nextjs';

export function adminMonitoringOptions() {
  try {
    const build = monitoringBuild(
      'admin',
      adminEnv.sentryDsn,
      adminEnv.appEnvironment,
      adminEnv.buildRevision,
    );
    if (!build) return undefined;

    return {
      ...build,
      defaultIntegrations: false as const,
      enableLogs: false,
      sendDefaultPii: false,
      sendClientReports: false,
      maxBreadcrumbs: 0,
      beforeSend: (event: ErrorEvent, hint: EventHint) => {
        hint.attachments = [];
        return scrubMonitoringError(event, build);
      },
    };
  } catch {
    return undefined;
  }
}
