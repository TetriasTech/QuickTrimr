import {
  Avatar,
  Button,
  Card,
  ErrorState,
  LoadingState,
  Screen,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  useAppAppearance,
  type AppearancePreference,
} from '@/brand/appearance';
import { SignOutButton } from '@/features/auth/screens/sign-out-button';
import { readBarberProfile } from '@/features/onboarding/barber-profile';
import { readClientProfile } from '@/features/onboarding/client-profile';
import { publicProfileInitials } from '@/features/public-profiles/public-profile-presentation';
import { useMobileSession } from '@/features/session/session-provider';
import { mobileEnv } from '@/lib/env';
import { queryKeys } from '@/lib/query/query-keys';

import type { ReactNode } from 'react';

type Setting = { title: string; detail: string; href: Href };

const clientSettings: readonly Setting[] = [
  {
    title: 'Edit profile',
    detail: 'Name, mobile number and profile photo',
    href: '/(client)/edit-profile',
  },
  {
    title: 'Service addresses',
    detail: 'Manage where your barber comes to you',
    href: '/addresses',
  },
];

const barberSettings: readonly Setting[] = [
  {
    title: 'Edit barber profile',
    detail: 'Photo, bio, experience and scheduled travel area',
    href: '/(barber)/edit-profile',
  },
  {
    title: 'Services, prices & photos',
    detail: 'Manage your menu and show examples of your work',
    href: '/barber-services',
  },
  {
    title: 'Gallery',
    detail: 'Add photos of your work to your public profile',
    href: '/(barber)/gallery',
  },
  {
    title: 'Available Now',
    detail: 'Set your current work location and travel radius',
    href: '/available-now',
  },
  {
    title: 'Payments setup',
    detail: 'Manage your Stripe account',
    href: '/connect',
  },
  {
    title: 'Earnings & balance',
    detail: 'View your earnings and payout history',
    href: '/(barber)/earnings',
  },
];

function ProfilePanel({
  name,
  photo,
  subtitle,
  settings,
}: {
  name: string;
  photo: string | null;
  subtitle: string;
  settings: readonly Setting[];
}) {
  const { colors, typography } = useTheme();
  return (
    <>
      <Card
        style={{ alignItems: 'center', gap: spacing.md, padding: spacing.xl }}
      >
        <Avatar
          accessibilityLabel={photo ? 'Your profile photo' : 'Your initials'}
          initials={publicProfileInitials(name)}
          size="large"
          {...(photo ? { source: { uri: photo } } : {})}
        />
        <View style={{ alignItems: 'center', gap: spacing.xs }}>
          <Text style={[typography.title, { textAlign: 'center' }]}>
            {name}
          </Text>
          <Text style={typography.subhead}>{subtitle}</Text>
        </View>
      </Card>
      <View style={{ gap: spacing.sm }}>
        {settings.map(({ title, detail, href }) => (
          <Link key={title} href={href} asChild>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={title}
              accessibilityHint={detail}
            >
              {({ pressed }) => (
                <Card
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: spacing.md,
                    opacity: pressed ? 0.72 : 1,
                  }}
                >
                  <View style={{ flex: 1, gap: spacing.xs }}>
                    <Text style={typography.headline}>{title}</Text>
                    <Text style={typography.caption}>{detail}</Text>
                  </View>
                  <Text
                    importantForAccessibility="no"
                    style={[typography.headline, { color: colors.accent }]}
                  >
                    ›
                  </Text>
                </Card>
              )}
            </Pressable>
          </Link>
        ))}
      </View>
    </>
  );
}

function ProfileScreen({ children }: { children: ReactNode }) {
  const { typography } = useTheme();
  const { preference, setPreference } = useAppAppearance();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  return (
    <Screen scroll contentContainerStyle={{ gap: spacing.lg }}>
      <Text accessibilityRole="header" style={typography.display}>
        Profile
      </Text>
      {children}
      <Card>
        <Text style={typography.headline}>Appearance</Text>
        <View style={{ flexDirection: 'row', gap: spacing.xs }}>
          {(
            [
              ['dark', 'Dark'],
              ['light', 'Light'],
              ['system', 'System'],
            ] as const satisfies readonly (readonly [
              AppearancePreference,
              string,
            ])[]
          ).map(([value, label]) => (
            <Button
              key={value}
              label={label}
              size="small"
              style={{ flex: 1, paddingHorizontal: spacing.xs }}
              variant={value === preference ? 'primary' : 'secondary'}
              accessibilityState={{ selected: value === preference }}
              disabled={saving}
              onPress={() => {
                setSaving(true);
                setError(false);
                setPreference(value)
                  .catch(() => setError(true))
                  .finally(() => setSaving(false));
              }}
            />
          ))}
        </View>
        {error && (
          <Text accessibilityRole="alert" style={typography.body}>
            Could not save your appearance setting. Try again.
          </Text>
        )}
      </Card>
      <SignOutButton />
    </Screen>
  );
}

export function ClientProfileHub({ userId }: { userId: string }) {
  const { supabase } = useMobileSession();
  const query = useQuery({
    queryKey: queryKeys.onboarding.clientProfile(userId),
    queryFn: ({ signal }) => readClientProfile(supabase, userId, signal),
    retry: false,
  });
  return (
    <ProfileScreen>
      {query.isError ? (
        <ErrorState
          message="Could not load your profile."
          onRetry={() => {
            query.refetch().catch(() => undefined);
          }}
        />
      ) : !query.data ? (
        <LoadingState message="Loading your profile…" />
      ) : (
        <ProfilePanel
          name={query.data.displayName || 'Your profile'}
          photo={query.data.photoUrl}
          subtitle="Client account"
          settings={clientSettings}
        />
      )}
    </ProfileScreen>
  );
}

export function BarberProfileHub({ userId }: { userId: string }) {
  const { supabase } = useMobileSession();
  const query = useQuery({
    queryKey: queryKeys.onboarding.barberProfile(userId),
    queryFn: ({ signal }) => readBarberProfile(supabase, userId, signal),
    retry: false,
  });
  const profile = query.data?.profile;
  return (
    <ProfileScreen>
      {query.isError ? (
        <ErrorState
          message="Could not load your profile."
          onRetry={() => {
            query.refetch().catch(() => undefined);
          }}
        />
      ) : !query.data ? (
        <LoadingState message="Loading your profile…" />
      ) : (
        <ProfilePanel
          name={profile?.displayName ?? 'Your barber profile'}
          photo={
            profile?.photoUrl
              ? new URL(profile.photoUrl, mobileEnv.supabaseUrl).href
              : null
          }
          subtitle={profile?.approximateArea.label ?? 'Barber account'}
          settings={barberSettings}
        />
      )}
    </ProfileScreen>
  );
}
