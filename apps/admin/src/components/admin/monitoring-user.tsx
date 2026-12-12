'use client';

// Bind monitoring to the lifetime of the interactive authenticated workspace.
import { monitoringIdentity } from '@quicktrimr/shared';
import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';

export function MonitoringUser({ userId }: { userId: string }) {
  useEffect(() => {
    if (!Sentry.getClient()) return;
    Sentry.setUser(monitoringIdentity(userId));
    return () => Sentry.setUser(null);
  }, [userId]);
  return null;
}
