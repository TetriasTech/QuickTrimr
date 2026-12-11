import { ErrorState, Screen } from '@quicktrimr/ui';
import { useEffect } from 'react';

import { AppAppearanceProvider } from '@/brand/appearance';
import { reportMobileError } from '@/lib/error-monitoring';

import type { ErrorBoundaryProps } from 'expo-router';

export function MobileErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    reportMobileError(error);
  }, [error]);

  return (
    <AppAppearanceProvider>
      <Screen>
        <ErrorState message="Could not load QuickTrimr." onRetry={retry} />
      </Screen>
    </AppAppearanceProvider>
  );
}
