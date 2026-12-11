import {
  BrandLockup,
  Button,
  Screen,
  radius,
  sizes,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';
import { useEffect } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import Animated, { useReducedMotion } from 'react-native-reanimated';

import { availabilityApi } from '@/features/availability/availability-api';
import { PushPermissionAction } from '@/features/push-notifications/push-permission-action';
import { useMobileSession } from '@/features/session/session-provider';
import { localTime } from '@/lib/presentation/calendar-sections';
import { queryKeys } from '@/lib/query/query-keys';

import { ReliabilityNotice, useReliabilityNotice } from './reliability-notice';

export function BarberHomeScreen() {
  const { brand, colors, typography } = useTheme();
  const { supabase, userId } = useMobileSession();
  const focused = useIsFocused();
  const reduceMotion = useReducedMotion();
  const cache = useQueryClient();
  const api = availabilityApi(supabase, userId ?? '');
  const key = queryKeys.availability.state(userId ?? '');
  const availability = useQuery({
    queryKey: key,
    enabled: Boolean(userId && focused),
    queryFn: ({ signal }) => api.read(signal),
  });
  const notice = useReliabilityNotice(focused);
  const { data, refetch, dataUpdatedAt } = availability;
  const session = data?.session;
  const isActive = Boolean(
    !availability.isError &&
    session?.isActive &&
    data?.onboardingEligible &&
    data.reliability.availableNowAllowed,
  );
  const notVerified = data?.onboardingEligible === false;
  const restricted = data?.reliability.availableNowAllowed === false;
  const end = session?.availableUntil;
  useEffect(() => {
    if (!focused || !isActive || !end || !data?.serverNow) return;
    // Refresh the presentation at the known boundary. The server owns session expiry.
    const delay =
      Date.parse(end) -
      Date.parse(data.serverNow) -
      (Date.now() - dataUpdatedAt);
    const wake = setTimeout(
      () => {
        refetch().catch(() => undefined);
      },
      Math.max(0, delay),
    );
    return () => clearTimeout(wake);
  }, [data?.serverNow, dataUpdatedAt, end, focused, isActive, refetch]);

  const stop = useMutation({
    mutationFn: api.stop,
    onSettled: () => cache.invalidateQueries({ queryKey: key, exact: true }),
  });
  const activeColor =
    colors.background === brand.palette.night
      ? brand.palette.citrus
      : colors.accent;
  const action = isActive
    ? 'Go offline'
    : notVerified
      ? 'Verify with Stripe'
      : restricted
        ? 'View availability'
        : 'Go available';
  return (
    <Screen
      scroll
      refreshControl={
        <RefreshControl
          refreshing={availability.isRefetching || notice.isRefetching}
          onRefresh={() => {
            Promise.all([refetch(), notice.refetch()]).catch(() => undefined);
          }}
          tintColor={colors.accent}
        />
      }
    >
      <BrandLockup />
      <Text accessibilityRole="header" style={typography.title}>
        Your workday
      </Text>
      <ReliabilityNotice query={notice} />
      <PushPermissionAction audience="barber" />
      <View
        style={{
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: isActive ? activeColor : colors.border,
          borderRadius: radius.lg,
          padding: spacing.lg,
          gap: spacing.md,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
          }}
        >
          <View
            style={{
              width: 12,
              height: 12,
              justifyContent: 'center',
              alignItems: 'center',
            }}
          >
            {isActive && focused && !reduceMotion ? (
              <Animated.View
                style={{
                  position: 'absolute',
                  width: 12,
                  height: 12,
                  borderRadius: radius.full,
                  backgroundColor: activeColor,
                  animationName: {
                    from: { opacity: 0.55, transform: [{ scale: 1 }] },
                    to: { opacity: 0, transform: [{ scale: 2.25 }] },
                  },
                  animationDuration: 1800,
                  animationIterationCount: 'infinite',
                  animationTimingFunction: 'ease-out',
                }}
              />
            ) : null}
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: radius.full,
                backgroundColor: isActive ? activeColor : colors.textMuted,
              }}
            />
          </View>
          <Text style={typography.caption}>
            {isActive
              ? 'ONLINE'
              : availability.isError
                ? 'STATUS UNAVAILABLE'
                : data
                  ? 'OFFLINE'
                  : 'CHECKING STATUS'}
          </Text>
        </View>
        <Text accessibilityRole="header" style={typography.title}>
          Available Now
        </Text>
        <Text style={typography.subhead}>
          {notVerified
            ? 'Complete identity and payouts in Stripe before receiving requests.'
            : restricted
              ? 'Check your current availability restrictions.'
              : isActive
                ? end
                  ? `Receiving requests until ${localTime.format(new Date(end))}.`
                  : 'Receiving requests.'
                : 'Set your location, travel radius and end time to start receiving requests.'}
        </Text>
        <Button
          label={action}
          size="large"
          variant={isActive ? 'secondary' : 'highlight'}
          disabled={!data || availability.isError || stop.isPending}
          loading={stop.isPending}
          onPress={() => {
            if (isActive && session) stop.mutate(session.id);
            else if (notVerified) router.push('/connect');
            else router.push('/available-now');
          }}
        />
        {stop.isError ? (
          <Text
            accessibilityRole="alert"
            style={[typography.caption, { color: colors.danger }]}
          >
            Could not turn availability off. Check your current status and try
            again.
          </Text>
        ) : null}
        {availability.isError ? (
          <Button
            label="Refresh availability"
            size="small"
            variant="ghost"
            onPress={() => {
              refetch().catch(() => undefined);
            }}
          />
        ) : isActive ? (
          <Button
            label="Edit session"
            size="small"
            variant="ghost"
            onPress={() => router.push('/available-now')}
          />
        ) : null}
      </View>
      <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
        {(
          [
            ['Services, prices & photos', '/barber-services'],
            ['Earnings & balance', '/(barber)/earnings'],
          ] as const
        ).map(([label, path]) => (
          <Pressable
            key={path}
            accessibilityRole="button"
            onPress={() => router.push(path)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              minHeight: sizes.controlMedium,
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
              backgroundColor: pressed ? colors.surface : colors.transparent,
            })}
          >
            <Text style={typography.headline}>{label}</Text>
            <Text importantForAccessibility="no" style={typography.caption}>
              ›
            </Text>
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}
