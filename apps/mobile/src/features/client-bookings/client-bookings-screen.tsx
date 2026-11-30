import { SegmentedControl } from '@expo/ui/community/segmented-control';
import { CLIENT_BOOKING_SEGMENTS } from '@quicktrimr/shared';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  StatusBadge,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { formatAudCents } from '@quicktrimr/ui/presentation';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';

import { queryKeys } from '@/lib/query/query-keys';

import {
  bookingAppointment,
  clientBookingNextStep,
} from './booking-presentation';

import type { ClientBookingsApi } from './client-bookings-api';
import type {
  ClientBookingPage,
  ClientBookingSummary,
} from '@quicktrimr/validation';

const labels = ['Active', 'Upcoming', 'Past'];
const emptyMessages = {
  active: 'You have no active bookings or requests.',
  upcoming: 'You have no upcoming appointments.',
  past: 'Your past bookings and requests will appear here.',
} as const;

const rowKey = (row: ClientBookingSummary) => `${row.kind}:${row.id}`;
const separator = () => <View style={{ height: spacing.md }} />;

function BookingCard({
  row,
  onOpen,
}: {
  row: ClientBookingSummary;
  onOpen: (row: ClientBookingSummary) => void;
}) {
  const { typography } = useTheme();
  return (
    <Card variant="outlined">
      <StatusBadge status={row.status} />
      <Text accessibilityRole="header" style={typography.headline}>
        {row.serviceName ?? 'Barber service'}
      </Text>
      <Text style={typography.body}>
        {row.barberName ?? 'Barber details unavailable'} ·{' '}
        {bookingAppointment(row)}
      </Text>
      {row.servicePriceCents !== null ? (
        <Text style={typography.price}>
          {formatAudCents(row.servicePriceCents)}
        </Text>
      ) : null}
      <Text style={typography.caption}>
        {clientBookingNextStep[row.status]}
      </Text>
      <Button
        label={row.kind === 'request' ? 'View request' : 'View booking'}
        size="small"
        variant="secondary"
        onPress={() => onOpen(row)}
      />
    </Card>
  );
}

export function ClientBookingsScreen({
  api,
  userId,
  focused,
  onOpen,
}: {
  api: ClientBookingsApi;
  userId: string;
  focused: boolean;
  onOpen: (row: ClientBookingSummary) => void;
}) {
  const { colors } = useTheme();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const segment =
    CLIENT_BOOKING_SEGMENTS[selectedIndex] ?? CLIENT_BOOKING_SEGMENTS[0];
  const query = useInfiniteQuery({
    queryKey: queryKeys.bookings.clientList(userId, segment),
    queryFn: ({ pageParam, signal }) => api.list(segment, pageParam, signal),
    initialPageParam: null as ClientBookingPage['nextCursor'],
    getNextPageParam: (page) => page.nextCursor,
    enabled: focused,
    staleTime: 0,
  });
  const entries = query.data?.pages.flatMap((page) => page.items) ?? [];
  const rows = [...new Map(entries.map((row) => [rowKey(row), row])).values()];
  const failed = query.isError || query.fetchStatus === 'paused';
  const refresh = () => {
    query.refetch().catch(() => undefined);
  };

  return (
    <Screen edges={['right', 'bottom', 'left']}>
      <SegmentedControl
        values={labels}
        selectedIndex={selectedIndex}
        onChange={(event) =>
          setSelectedIndex(event.nativeEvent.selectedSegmentIndex)
        }
        tintColor={colors.accent}
        testID="client-booking-segments"
      />
      <FlatList
        key={segment}
        style={{ flex: 1 }}
        data={rows}
        keyExtractor={rowKey}
        renderItem={({ item }) => <BookingCard row={item} onOpen={onOpen} />}
        ItemSeparatorComponent={separator}
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching}
            onRefresh={refresh}
            tintColor={colors.accent}
          />
        }
        ListHeaderComponent={
          failed ? (
            <View style={{ marginBottom: spacing.md }}>
              <ErrorState
                message="Could not load bookings."
                onRetry={refresh}
              />
            </View>
          ) : null
        }
        ListEmptyComponent={
          failed ? null : query.data ? (
            <EmptyState message={emptyMessages[segment]} />
          ) : (
            <LoadingState message="Loading bookings…" />
          )
        }
        ListFooterComponent={
          query.hasNextPage ? (
            <Button
              label="Load more"
              style={{ marginTop: spacing.md }}
              variant="secondary"
              loading={query.isFetchingNextPage}
              disabled={query.isFetching}
              onPress={() => {
                query
                  .fetchNextPage({ cancelRefetch: false })
                  .catch(() => undefined);
              }}
            />
          ) : null
        }
      />
    </Screen>
  );
}
