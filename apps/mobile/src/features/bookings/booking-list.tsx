import { SegmentedControl } from '@expo/ui/community/segmented-control';
import { CLIENT_BOOKING_SEGMENTS } from '@quicktrimr/shared';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { RefreshControl, SectionList, Text, View } from 'react-native';

import { calendarSections } from '@/lib/presentation/calendar-sections';

import type { ClientBookingSegment } from '@quicktrimr/validation';
import type { ReactElement } from 'react';

const labels = ['Active', 'Upcoming', 'Past'];
type BookingDates = { scheduledFor: string | null; statusChangedAt: string };

export function BookingList<Row extends BookingDates, Cursor>({
  focused,
  keyForSegment,
  load,
  renderRow,
  rowKey,
  emptyMessages,
}: {
  focused: boolean;
  keyForSegment: (segment: ClientBookingSegment) => readonly unknown[];
  load: (
    segment: ClientBookingSegment,
    cursor: Cursor | null,
    signal: AbortSignal,
  ) => Promise<{ items: Row[]; nextCursor: Cursor | null }>;
  renderRow: (row: Row, segment: ClientBookingSegment) => ReactElement;
  rowKey: (row: Row) => string;
  emptyMessages: Readonly<Record<ClientBookingSegment, string>>;
}) {
  const { colors, typography } = useTheme();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const segment =
    CLIENT_BOOKING_SEGMENTS[selectedIndex] ?? CLIENT_BOOKING_SEGMENTS[0];
  const query = useInfiniteQuery({
    queryKey: keyForSegment(segment),
    // A continuation only comes from the validated response returned by load.
    queryFn: ({ pageParam, signal }) =>
      load(segment, pageParam as Cursor | null, signal),
    initialPageParam: null as Cursor | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: focused,
    staleTime: 0,
  });
  const entries = query.data?.pages.flatMap((page) => page.items) ?? [];
  const rows = [...new Map(entries.map((row) => [rowKey(row), row])).values()];
  const sections = calendarSections(rows, (row) =>
    segment === 'upcoming'
      ? (row.scheduledFor ?? row.statusChangedAt)
      : row.statusChangedAt,
  );
  const failed = query.isError || query.fetchStatus === 'paused';
  const refresh = () => {
    query.refetch().catch(() => undefined);
  };
  return (
    <Screen
      contentContainerStyle={{
        gap: spacing.compact,
        paddingHorizontal: spacing.inset,
        paddingBottom: 0,
      }}
    >
      <Text accessibilityRole="header" style={typography.title}>
        Bookings
      </Text>
      <SegmentedControl
        values={labels}
        selectedIndex={selectedIndex}
        onChange={(event) =>
          setSelectedIndex(event.nativeEvent.selectedSegmentIndex)
        }
        tintColor={colors.accent}
        testID="booking-segments"
      />
      <SectionList
        key={segment}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: spacing.lg }}
        sections={sections}
        keyExtractor={rowKey}
        renderItem={({ item }) => renderRow(item, segment)}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) => (
          <Text
            accessibilityRole="header"
            style={[
              typography.headline,
              { marginTop: spacing.md, marginBottom: spacing.xs },
            ]}
          >
            {section.title}
          </Text>
        )}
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
