import { scheduledTimeIssue } from '@quicktrimr/domain';
import { BOOKING_TYPE_VALUE } from '@quicktrimr/shared';
import {
  Button,
  ErrorState,
  LoadingState,
  Screen,
  useTheme,
} from '@quicktrimr/ui';
import { useQuery } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { Text } from 'react-native';

import { discoveryApi } from '@/features/discovery/discovery-api';
import { RequestedTimeField } from '@/features/discovery/requested-time-field';
import { useMobileSession } from '@/features/session/session-provider';
import { queryKeys } from '@/lib/query/query-keys';
import { useBookingDraftStore } from '@/stores/booking-draft-store';

export default function ChooseRequestTimeRoute() {
  const { userId, supabase } = useMobileSession();
  const router = useRouter();
  const { typography } = useTheme();
  const draft = useBookingDraftStore();
  const ready = Boolean(
    userId &&
    draft.selectedAddressId &&
    draft.selectedBarberId &&
    draft.selectedServiceCategoryId &&
    draft.selectedBookingType === BOOKING_TYPE_VALUE.SCHEDULED,
  );
  const inputs = useQuery({
    queryKey: queryKeys.discovery.inputs(userId ?? '', draft.selectedAddressId),
    queryFn: ({ signal }) =>
      discoveryApi(supabase, userId!).inputs(draft.selectedAddressId, signal),
    enabled: ready,
    retry: false,
  });
  const data = inputs.data;
  const serverNow = data
    ? Date.parse(data.serverNow) +
      Math.max(0, Date.now() - inputs.dataUpdatedAt)
    : NaN;
  const issue =
    data && draft.scheduledFor
      ? scheduledTimeIssue(
          Date.parse(draft.scheduledFor),
          serverNow,
          data.scheduling,
        )
      : undefined;

  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: 'Request a time',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Screen scroll edges={['right', 'bottom', 'left']}>
        <Text accessibilityRole="header" style={typography.title}>
          When would you like a trim?
        </Text>
        {!ready || inputs.isError || (data && !data.address) ? (
          <ErrorState
            message="Could not load booking options for this address."
            onRetry={
              ready
                ? () => inputs.refetch().catch(() => undefined)
                : () => router.replace('/(client)/(tabs)')
            }
          />
        ) : data ? (
          <>
            <RequestedTimeField
              serverNow={serverNow}
              scheduling={data.scheduling}
              value={draft.scheduledFor}
              error={issue}
              onChange={(scheduledFor) => draft.patchDraft({ scheduledFor })}
            />
            <Button
              label="Review request"
              disabled={!draft.scheduledFor || !!issue}
              onPress={() =>
                router.push({
                  pathname: '/requests/review',
                  params: { source: 'scheduled' },
                })
              }
            />
          </>
        ) : (
          <LoadingState message="Loading booking options…" />
        )}
      </Screen>
    </>
  );
}
