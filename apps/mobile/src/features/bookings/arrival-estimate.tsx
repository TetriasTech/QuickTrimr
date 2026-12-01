import { Card, useTheme } from '@quicktrimr/ui';
import { Text } from 'react-native';

import type { FreshEta } from '@quicktrimr/validation';
import type { ReactNode } from 'react';

export function ArrivalEstimate({
  estimate,
  children,
}: {
  estimate: FreshEta | null;
  children?: ReactNode;
}) {
  const { typography } = useTheme();
  return (
    <Card variant="outlined">
      <Text accessibilityRole="header" style={typography.headline}>
        Arrival estimate
      </Text>
      {estimate ? (
        <>
          <Text accessibilityLiveRegion="polite" style={typography.body}>
            {estimate.etaMinutes} min
          </Text>
          <Text style={typography.caption}>
            Updated{' '}
            {new Date(estimate.etaUpdatedAt).toLocaleTimeString([], {
              hour: 'numeric',
              minute: '2-digit',
            })}
          </Text>
          <Text style={typography.body}>Google Maps</Text>
        </>
      ) : (
        <Text accessibilityLiveRegion="polite" style={typography.body}>
          ETA unavailable.
        </Text>
      )}
      {children}
    </Card>
  );
}
