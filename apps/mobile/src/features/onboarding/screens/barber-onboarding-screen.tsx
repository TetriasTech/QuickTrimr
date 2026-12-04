import {
  Button,
  ErrorState,
  LoadingState,
  Screen,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { barberOnboardingStateSchema } from '@quicktrimr/validation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { SignOutButton } from '@/features/auth/screens/sign-out-button';
import { ConnectCard } from '@/features/connect/connect-card';
import { useConnect } from '@/features/connect/connect-provider';
import { BarberServicesScreen } from '@/features/services/barber-services-screen';
import { useMobileSession } from '@/features/session/session-provider';
import { readOwnedRpc } from '@/lib/api/read-owned-rpc';
import { queryKeys } from '@/lib/query/query-keys';

import { BarberProfileScreen } from './barber-profile-screen';

import type { loadProfile } from '@/features/session/load-profile';

type Step = 'profile' | 'services' | 'identity';

function SetupSteps({ step }: { step: Step }) {
  const { colors, typography } = useTheme();
  const steps = [
    ['profile', 'Profile'],
    ['services', 'Services'],
    ['identity', 'Identity & payouts'],
  ] as const;
  const position = steps.findIndex(([id]) => id === step);
  return (
    <View
      accessibilityLabel={`Barber setup, step ${position + 1} of ${steps.length}: ${steps[position]?.[1]}`}
      accessible
      style={{ gap: spacing.sm }}
    >
      <Text style={typography.caption}>Barber setup</Text>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        {steps.map(([id, label], index) => (
          <View key={id} style={{ flex: 1, gap: spacing.xs }}>
            <View
              style={{
                height: 2,
                backgroundColor:
                  index <= position ? colors.accent : colors.border,
              }}
            />
            <Text
              style={[
                typography.caption,
                index === position && { color: colors.accent },
              ]}
            >
              {label}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export function BarberOnboardingScreen({ userId }: { userId: string }) {
  const { supabase } = useMobileSession();
  const connect = useConnect();
  const { colors, typography } = useTheme();
  const cache = useQueryClient();
  const setupKey = queryKeys.onboarding.barberSetup(userId);
  const [step, setStep] = useState<Step>();

  async function read(
    operation: 'read_barber_onboarding' | 'finish_barber_onboarding',
    signal?: AbortSignal,
  ) {
    const { data, error } = await readOwnedRpc(
      supabase,
      userId,
      operation,
      {},
      signal,
    );
    if (error) throw error;
    return barberOnboardingStateSchema.parse(data);
  }

  const setup = useQuery({
    queryKey: setupKey,
    queryFn: ({ signal }) => read('read_barber_onboarding', signal),
    retry: false,
  });
  const finish = useMutation({
    async mutationFn() {
      await cache.cancelQueries({
        queryKey: queryKeys.session.profile(userId),
        exact: true,
      });
      return read('finish_barber_onboarding');
    },
    onSuccess(progress) {
      cache.setQueryData(setupKey, progress);
      if (progress.onboardingComplete) {
        cache.setQueryData<Awaited<ReturnType<typeof loadProfile>>>(
          queryKeys.session.profile(userId),
          (profile) =>
            profile?.role === 'barber'
              ? { ...profile, onboardingComplete: true }
              : profile,
        );
      } else {
        if (!progress.stripeReady) connect.checkStatus();
        setStep(undefined);
      }
    },
  });
  const progress = setup.data;
  if (!progress) {
    return (
      <Screen>
        {setup.isError || setup.fetchStatus === 'paused' ? (
          <ErrorState
            message="Could not load your saved setup."
            onRetry={() => {
              setup.refetch().catch(() => undefined);
            }}
          />
        ) : (
          <LoadingState message="Loading your setup…" />
        )}
        <SignOutButton />
      </Screen>
    );
  }

  const active =
    step ??
    (!progress.profileReady
      ? 'profile'
      : !progress.servicesReady
        ? 'services'
        : 'identity');
  const header = <SetupSteps step={active} />;
  if (active === 'profile') {
    return (
      <BarberProfileScreen
        userId={userId}
        setupHeader={header}
        onContinue={() => setStep('services')}
      />
    );
  }
  if (active === 'services') {
    return (
      <BarberServicesScreen
        userId={userId}
        setupHeader={header}
        hasSavedService={progress.servicesReady}
        onEditProfile={() => setStep('profile')}
        onContinue={() => setStep('identity')}
      />
    );
  }

  const status = connect.status.data;
  const verified =
    status?.accountStatus === 'verified' &&
    status.chargesEnabled &&
    status.payoutsEnabled &&
    !connect.status.isError;
  const waiting = connect.status.isFetching || connect.busy;
  return (
    <Screen scroll contentContainerStyle={{ gap: spacing.lg }}>
      {header}
      <ConnectCard onboarding />
      {verified && (
        <Button
          label="Finish setup"
          disabled={waiting}
          loading={finish.isPending}
          onPress={() => finish.mutate()}
        />
      )}
      {finish.isError || finish.data?.onboardingComplete === false ? (
        <Text
          accessibilityRole="alert"
          style={[typography.subhead, { color: colors.danger }]}
        >
          {finish.isError
            ? 'Could not finish setup. Please try again.'
            : 'Setup is incomplete. Check your saved details and Stripe status.'}
        </Text>
      ) : null}
      <Button
        label="Back to services"
        variant="ghost"
        disabled={finish.isPending || connect.busy}
        onPress={() => setStep('services')}
      />
      <SignOutButton />
    </Screen>
  );
}
