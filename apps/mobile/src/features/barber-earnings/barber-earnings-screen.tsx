import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import {
  formatAudCents,
  getStatusPresentation,
} from '@quicktrimr/ui/presentation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';

import { queryKeys } from '@/lib/query/query-keys';

import { EarningCard, PayoutCard } from './earnings-cards';

import type { BarberEarningsApi, EarningsCursor } from './barber-earnings-api';
import type { BarberEarningsPage } from '@quicktrimr/validation';

const otherTotals = ['pending', 'queued_for_payout', 'paid_out'] as const;
const separator = () => <View style={{ height: spacing.md }} />;

function Overview({
  summary,
  date,
  activePayouts,
  onSelect,
}: {
  summary: NonNullable<BarberEarningsPage['summary']>;
  date: Intl.DateTimeFormat;
  activePayouts: boolean;
  onSelect: (payouts: boolean) => void;
}) {
  const { brand, typography } = useTheme();
  const { payout, totals } = summary;
  return (
    <View style={{ gap: spacing.md, paddingBottom: spacing.md }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        <Button
          label="Recent earnings"
          variant={activePayouts ? 'secondary' : 'primary'}
          size="small"
          accessibilityState={{ selected: !activePayouts }}
          onPress={() => onSelect(false)}
        />
        <Button
          label="Payout activity"
          variant={activePayouts ? 'primary' : 'secondary'}
          size="small"
          accessibilityState={{ selected: activePayouts }}
          onPress={() => onSelect(true)}
        />
      </View>
      {activePayouts ? null : (
        <>
          <Card style={{ backgroundColor: brand.palette.forest }}>
            <Text style={[typography.eyebrow, { color: brand.palette.citrus }]}>
              Available balance
            </Text>
            <Text style={[typography.display, { color: brand.palette.ivory }]}>
              {formatAudCents(totals.available)}
            </Text>
            <Text style={[typography.body, { color: brand.palette.ivory }]}>
              This is your QuickTrimr balance. It isn’t money in your bank
              account yet.
            </Text>
          </Card>
          <Card variant="outlined">
            {otherTotals.map((status) => (
              <View
                key={status}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  gap: spacing.sm,
                }}
              >
                <Text style={[typography.body, { flexShrink: 1 }]}>
                  {status === 'paid_out'
                    ? 'Paid out (all time)'
                    : getStatusPresentation('earning', status).label}
                </Text>
                <Text style={typography.headline}>
                  {formatAudCents(totals[status])}
                </Text>
              </View>
            ))}
          </Card>
        </>
      )}
      <Card>
        <Text accessibilityRole="header" style={typography.headline}>
          Next scheduled processing
        </Text>
        <Text style={typography.body}>
          {date.format(new Date(payout.nextProcessingAt))}
        </Text>
        <Text style={typography.caption}>{payout.timezone}</Text>
        <Text style={typography.body}>
          Eligible earnings are reviewed for payout on this date. Bank holidays
          or account holds can delay arrival.
        </Text>
      </Card>
      {payout.holds.map((hold) => (
        <Card key={hold.barberId} variant="outlined">
          <Text accessibilityRole="header" style={typography.headline}>
            Action required
          </Text>
          <Text style={typography.body}>
            {formatAudCents(hold.balanceCents)} on hold
          </Text>
          <Text style={typography.body}>{hold.reason}</Text>
          <Text style={typography.body}>{hold.nextAction}</Text>
        </Card>
      ))}
    </View>
  );
}

export function BarberEarningsScreen({
  api,
  userId,
  focused,
  onBooking,
}: {
  api: BarberEarningsApi;
  userId: string;
  focused: boolean;
  onBooking: (bookingId: string) => void;
}) {
  const [showPayouts, setShowPayouts] = useState(false);
  const [payoutCursor, setPayoutCursor] = useState<string | null>(null);
  const history = useInfiniteQuery({
    queryKey: queryKeys.earnings.history(userId),
    enabled: focused,
    initialPageParam: null as EarningsCursor,
    queryFn: ({ pageParam, signal }) => api.history(pageParam, signal),
    getNextPageParam: (page) => page.nextCursor,
  });
  const olderPayouts = useQuery({
    queryKey: queryKeys.earnings.payouts(userId, payoutCursor),
    enabled: focused && showPayouts && payoutCursor !== null,
    queryFn: ({ signal }) => {
      if (!payoutCursor) throw new Error('Payout cursor missing.');
      return api.payouts(payoutCursor, signal);
    },
  });
  const summary = history.data?.pages[0]?.summary;
  const zone = summary?.payout.timezone;
  const date = useMemo(
    () =>
      zone
        ? new Intl.DateTimeFormat('en-AU', {
            dateStyle: 'medium',
            timeStyle: 'short',
            timeZone: zone,
          })
        : null,
    [zone],
  );
  const earnings = useMemo(
    () => history.data?.pages.flatMap((page) => page.earnings) ?? [],
    [history.data],
  );
  function refresh() {
    // React Query renders refresh errors alongside the last available data.
    history.refetch().catch(() => undefined);
    if (showPayouts && payoutCursor)
      olderPayouts.refetch().catch(() => undefined);
  }
  if (!summary || !date) {
    return (
      <Screen edges={['left', 'right', 'bottom']}>
        {history.isError || history.fetchStatus === 'paused' ? (
          <ErrorState
            message="Earnings could not be loaded."
            onRetry={refresh}
          />
        ) : (
          <LoadingState message="Loading earnings…" />
        )}
      </Screen>
    );
  }
  const payout = payoutCursor ? olderPayouts.data : summary.payout;
  const header = (
    <>
      {history.isRefetchError ||
      (payoutCursor && olderPayouts.isRefetchError) ? (
        <ErrorState
          message="Could not refresh. These amounts reflect the last update."
          onRetry={refresh}
        />
      ) : null}
      <Overview
        summary={summary}
        date={date}
        activePayouts={showPayouts}
        onSelect={setShowPayouts}
      />
    </>
  );
  const refreshControl = (
    <RefreshControl
      refreshing={
        history.isRefetching || (showPayouts && olderPayouts.isRefetching)
      }
      onRefresh={refresh}
    />
  );
  return (
    <Screen edges={['left', 'right', 'bottom']}>
      {showPayouts ? (
        <FlatList
          key="payouts"
          data={payout?.items ?? []}
          keyExtractor={({ id }) => id}
          renderItem={({ item }) => <PayoutCard item={item} date={date} />}
          ItemSeparatorComponent={separator}
          ListHeaderComponent={header}
          refreshControl={refreshControl}
          ListEmptyComponent={
            payout ? (
              <EmptyState
                title="No payouts yet"
                message="Queued payouts will appear here when your earnings enter a payout run."
              />
            ) : olderPayouts.isError ||
              olderPayouts.fetchStatus === 'paused' ? (
              <ErrorState
                message="Payout activity could not be loaded."
                onRetry={refresh}
              />
            ) : (
              <LoadingState message="Loading payouts…" />
            )
          }
          ListFooterComponent={
            <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
              {payout?.nextItemCursor ? (
                <Button
                  label="Next payout page"
                  variant="secondary"
                  onPress={() => setPayoutCursor(payout.nextItemCursor)}
                />
              ) : null}
              {payoutCursor ? (
                <Button
                  label="First payout page"
                  variant="ghost"
                  onPress={() => setPayoutCursor(null)}
                />
              ) : null}
            </View>
          }
        />
      ) : (
        <FlatList
          key="earnings"
          data={earnings}
          keyExtractor={({ id }) => id}
          renderItem={({ item }) => (
            <EarningCard earning={item} date={date} onBooking={onBooking} />
          )}
          ItemSeparatorComponent={separator}
          ListHeaderComponent={header}
          refreshControl={refreshControl}
          ListEmptyComponent={
            <EmptyState
              title="No earnings yet"
              message="Your first earning will appear after a booking payment is confirmed."
            />
          }
          ListFooterComponent={
            history.hasNextPage ? (
              <Button
                label={
                  history.isFetchNextPageError
                    ? 'Retry older earnings'
                    : 'Load older earnings'
                }
                variant="secondary"
                style={{ marginTop: spacing.md }}
                loading={history.isFetchingNextPage}
                disabled={history.isRefetching}
                onPress={() => {
                  history.fetchNextPage().catch(() => undefined);
                }}
              />
            ) : null
          }
        />
      )}
    </Screen>
  );
}
