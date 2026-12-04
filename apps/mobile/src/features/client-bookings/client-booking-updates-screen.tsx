import { BOOKING_STATUS_VALUE } from '@quicktrimr/shared';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  radius,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { clientBookingUpdatesPageSchema } from '@quicktrimr/validation';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router/react-navigation';
import { Pressable, SectionList, Text, View } from 'react-native';

import { useMobileSession } from '@/features/session/session-provider';
import { readOwnedRpc } from '@/lib/api/read-owned-rpc';
import { queryKeys } from '@/lib/query/query-keys';

import type { BookingStatus } from '@quicktrimr/shared';
import type { ClientBookingUpdatesPage } from '@quicktrimr/validation';

type BookingUpdate = ClientBookingUpdatesPage['items'][number];
type UpdateDay = { key: string; title: string; data: BookingUpdate[] };

const dayLabel = new Intl.DateTimeFormat('en-AU', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const updateTime = new Intl.DateTimeFormat('en-AU', { timeStyle: 'short' });

function groupByDay(rows: BookingUpdate[]) {
  const now = new Date();
  const priorDay = new Date(now);
  priorDay.setDate(now.getDate() - 1);
  const today = dayLabel.format(now);
  const yesterday = dayLabel.format(priorDay);
  const days = new Map<string, UpdateDay>();
  for (const row of rows) {
    const day = dayLabel.format(new Date(row.occurredAt));
    let section = days.get(day);
    if (!section) {
      section = {
        key: day,
        title: day === today ? 'Today' : day === yesterday ? 'Yesterday' : day,
        data: [],
      };
      days.set(day, section);
    }
    section.data.push(row);
  }
  return [...days.values()];
}

const updateTitles = {
  [BOOKING_STATUS_VALUE.REQUESTED]: 'Request sent',
  [BOOKING_STATUS_VALUE.EXPIRED]: 'Request expired',
  [BOOKING_STATUS_VALUE.DECLINED]: 'Barber declined',
  [BOOKING_STATUS_VALUE.ACCEPTED_PENDING_PAYMENT]: 'Barber accepted',
  [BOOKING_STATUS_VALUE.PAID_CONFIRMED]: 'Booking confirmed',
  [BOOKING_STATUS_VALUE.ON_THE_WAY]: 'Barber on the way',
  [BOOKING_STATUS_VALUE.ARRIVED]: 'Barber marked arrived',
  [BOOKING_STATUS_VALUE.COMPLETED_BY_BARBER]:
    'Barber marked the service complete',
  [BOOKING_STATUS_VALUE.COMPLETED_BY_CLIENT]: 'You confirmed completion',
  [BOOKING_STATUS_VALUE.COMPLETION_PROMPT_SENT]:
    'Completion confirmation requested',
  [BOOKING_STATUS_VALUE.COMPLETED]: 'Service complete',
  [BOOKING_STATUS_VALUE.CANCELLED]: 'Cancelled',
  [BOOKING_STATUS_VALUE.DISPUTED]: 'Issue reported',
  [BOOKING_STATUS_VALUE.REFUNDED]: 'Refund recorded',
  [BOOKING_STATUS_VALUE.ADMIN_RESOLVED]: 'Issue resolved',
} satisfies Record<BookingStatus, string>;

export function ClientBookingUpdatesScreen({
  userId,
  onOpen,
}: {
  userId: string;
  onOpen: (update: BookingUpdate) => void;
}) {
  const { supabase } = useMobileSession();
  const { colors, typography } = useTheme();
  const focused = useIsFocused();
  const updates = useInfiniteQuery({
    queryKey: queryKeys.bookings.clientUpdates(userId),
    initialPageParam: null as ClientBookingUpdatesPage['nextCursor'],
    queryFn: async ({ signal, pageParam }) => {
      const result = await readOwnedRpc(
        supabase,
        userId,
        'list_client_booking_updates',
        { p_cursor: pageParam },
        signal,
      );
      if (result.error) throw result.error;
      return clientBookingUpdatesPageSchema.parse(result.data);
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: focused,
    retry: false,
  });
  const rows = updates.data?.pages.flatMap((page) => page.items) ?? [];
  const refresh = () => updates.refetch().catch(() => undefined);

  return (
    <Screen
      edges={['right', 'bottom', 'left']}
      contentContainerStyle={{ flex: 1, padding: 0 }}
    >
      <SectionList
        sections={groupByDay(rows)}
        keyExtractor={(item) => `${item.kind}:${item.id}`}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) => (
          <Text
            accessibilityRole="header"
            style={[typography.headline, { marginTop: spacing.md }]}
          >
            {section.title}
          </Text>
        )}
        refreshing={updates.isRefetching}
        onRefresh={refresh}
        ListHeaderComponent={
          updates.isError || updates.fetchStatus === 'paused' ? (
            <ErrorState
              message={
                updates.fetchStatus === 'paused'
                  ? 'You’re offline. Reconnect to see updates.'
                  : 'Could not load booking updates.'
              }
              onRetry={refresh}
            />
          ) : null
        }
        ListEmptyComponent={
          updates.isPending && updates.fetchStatus !== 'paused' ? (
            <LoadingState message="Loading booking updates…" />
          ) : updates.isSuccess ? (
            <EmptyState
              title="You’re all caught up"
              message="Booking and request updates will appear here."
            />
          ) : null
        }
        ListFooterComponent={
          updates.hasNextPage && !updates.isError ? (
            <Button
              label="Load more"
              variant="secondary"
              loading={updates.isFetchingNextPage}
              onPress={() =>
                updates
                  .fetchNextPage({ cancelRefetch: false })
                  .catch(() => undefined)
              }
            />
          ) : null
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityHint={
              item.kind === 'booking'
                ? 'Opens the booking'
                : 'Opens the request'
            }
            onPress={() => onOpen(item)}
            style={({ pressed }) => ({
              backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: radius.md,
              padding: spacing.md,
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.sm,
            })}
          >
            <View style={{ flex: 1, gap: spacing.xs }}>
              <Text style={typography.headline}>
                {updateTitles[item.status]}
              </Text>
              {item.barberName ? (
                <Text style={typography.subhead}>{item.barberName}</Text>
              ) : null}
              <Text style={typography.caption}>
                {updateTime.format(new Date(item.occurredAt))}
              </Text>
            </View>
            <Text style={typography.headline} importantForAccessibility="no">
              ›
            </Text>
          </Pressable>
        )}
      />
    </Screen>
  );
}
