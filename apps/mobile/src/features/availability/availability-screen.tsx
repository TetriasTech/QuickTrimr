import { availableNowBoundsFit } from '@quicktrimr/domain';
import {
  Button,
  ErrorState,
  LoadingState,
  Screen,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { RefreshControl, Text, View } from 'react-native';

import { DateTimeFields } from '@/components/date-time-fields';
import { RadiusSlider } from '@/features/locations/radius-slider';
import {
  WorkingLocationPicker,
  type WorkingLocationCentre,
} from '@/features/locations/working-location-picker';
import { useMobileSession } from '@/features/session/session-provider';
import { EdgeFunctionError } from '@/lib/api/invoke-edge-function';
import { queryKeys } from '@/lib/query/query-keys';

import { availabilityApi } from './availability-api';
import {
  availabilityStatus,
  remainingText,
  restrictionText,
  standingLabels,
} from './availability-presentation';

import type {
  OwnAvailableNowState,
  StartAvailableNowSessionRequest,
} from '@quicktrimr/validation';

type Values = { radius: string; end: string };
export function AvailabilityScreen({ userId }: { userId: string }) {
  const { colors, typography } = useTheme();
  const { supabase } = useMobileSession();
  const api = availabilityApi(supabase, userId);
  const cache = useQueryClient();
  const key = queryKeys.availability.state(userId);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.read(signal),
    gcTime: 0,
  });
  const form = useForm<Values>({ defaultValues: { radius: '', end: '' } });
  const values = useWatch({ control: form.control });
  const hydrated = useRef(false);
  const [centre, setCentre] = useState<WorkingLocationCentre | null>(null);
  const [notice, setNotice] = useState('');
  const [locationError, setLocationError] = useState<string | undefined>();
  useEffect(() => {
    if (!query.data || hydrated.current) return;
    hydrated.current = true;
    const { minRadiusKm, maxRadiusKm } = query.data.config;
    const savedRadius = query.data.session?.radiusKm ?? minRadiusKm;
    form.reset({
      radius: String(
        savedRadius >= minRadiusKm && savedRadius <= maxRadiusKm
          ? savedRadius
          : minRadiusKm,
      ),
      end:
        query.data.session?.isActive && query.data.session.availableUntil
          ? query.data.session.availableUntil
          : new Date(
              Date.parse(query.data.serverNow) +
                query.data.config.maxHours * 3600000,
            ).toISOString(),
    });
  }, [query.data, form]);
  const change = useMutation({
    async mutationFn(action: 'start' | 'stop' | 'update') {
      setNotice('');
      form.clearErrors();
      setLocationError(undefined);
      if (action === 'stop') {
        const id = query.data?.session?.id;
        if (!id) throw new Error('No session.');
        await api.stop(id);
      } else {
        const input = {
          radiusKm: Number(values.radius),
          availableUntil: values.end ?? '',
        };
        const location: Partial<StartAvailableNowSessionRequest> =
          centre?.type === 'address'
            ? { directoryId: centre.id, locationSource: 'manual' }
            : centre?.type === 'gps'
              ? { lat: centre.lat, lng: centre.lng, locationSource: 'gps' }
              : {};
        if (action === 'update' && query.data?.session?.isActive) {
          await api.update({
            ...input,
            sessionId: query.data.session.id,
            ...(centre ? location : { keepLocation: true }),
          });
        } else await api.start({ ...input, ...location });
      }
      // A successful mutation followed by a failed read must be described as
      // unconfirmed state, not as a failed write or an optimistically enabled switch.
      setNotice('Change saved. Refreshing the server state…');
      const current = await api.read(new AbortController().signal);
      return current;
    },
    onSuccess(state) {
      cache.setQueryData(key, state);
      setNotice('');
      setCentre(null);
    },
    async onError(error) {
      if (error instanceof EdgeFunctionError) {
        const fields = error.response.fields ?? {};
        setLocationError(
          fields.directoryId ??
            fields.lat ??
            fields.lng ??
            fields.locationSource ??
            fields.keepLocation,
        );
        if (fields.radiusKm)
          form.setError('radius', { message: fields.radiusKm });
        if (fields.availableUntil)
          form.setError('end', { message: fields.availableUntil });
        setNotice(
          error.response.error === 'barber_unavailable'
            ? 'Your availability restriction changed. Check your standing above.'
            : error.response.error === 'onboarding_incomplete'
              ? 'Complete Stripe verification and payout setup before switching on.'
              : 'Could not save the change. Your entries have been kept.',
        );
      } else
        setNotice(
          'Could not confirm the change. Refresh to check the server state; your entries have been kept.',
        );
      await cache.invalidateQueries({ queryKey: key });
    },
  });
  const data = query.data;
  if (!data)
    return (
      <Screen scroll>
        {query.error ? (
          <ErrorState
            message="Check your connection and try again."
            onRetry={() => {
              query.refetch().catch(() => undefined);
            }}
          />
        ) : (
          <LoadingState message="Loading availability…" />
        )}
      </Screen>
    );
  const isActive = Boolean(data.session?.isActive);
  const serverNow = Date.parse(data.serverNow);
  const fits = availableNowBoundsFit(
    Number(values.radius),
    Date.parse(values.end ?? ''),
    serverNow,
    data.config,
  );
  const canStart =
    data.onboardingEligible &&
    data.reliability.availableNowAllowed &&
    !query.isError;
  const valid =
    fits.radiusKm && fits.availableUntil && (centre !== null || isActive);
  const busy = change.isPending;
  const maximum = serverNow + data.config.maxHours * 3600000;
  return (
    <Screen
      scroll
      edges={['left', 'right', 'bottom']}
      contentContainerStyle={{
        gap: spacing.md,
        paddingHorizontal: spacing.inset,
      }}
      refreshControl={
        <RefreshControl
          refreshing={query.isRefetching}
          onRefresh={() => {
            query.refetch().catch(() => undefined);
          }}
          tintColor={colors.accent}
        />
      }
    >
      {query.isError ? (
        <ErrorState
          message="Showing the last server state. Refresh before switching on."
          onRetry={() => {
            query.refetch().catch(() => undefined);
          }}
        />
      ) : null}
      <View
        style={{
          gap: spacing.xs,
          paddingBottom: spacing.md,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <Text accessibilityRole="header" style={typography.title}>
          {availabilityStatus(data)}
        </Text>
        {data.session ? <SessionDetails state={data} /> : null}
        {isActive ? (
          <Button
            label="Go offline"
            variant="ghost"
            size="small"
            loading={busy}
            style={{ alignSelf: 'flex-start' }}
            onPress={() => change.mutate('stop')}
          />
        ) : null}
      </View>
      {data.reliability.level !== 'good_standing' ? (
        <View style={{ gap: spacing.xs }}>
          <Text style={typography.headline}>
            Standing: {standingLabels[data.reliability.level]}
          </Text>
          <Text selectable style={typography.subhead}>
            {restrictionText(data)}
          </Text>
          {data.reliability.recoveryEligibleAt &&
          !data.reliability.requiresHumanReinstatement ? (
            <Text style={typography.caption}>
              Recovery eligibility:{' '}
              {new Date(data.reliability.recoveryEligibleAt).toLocaleString()}
            </Text>
          ) : null}
          {data.reliability.reviewRequired ? (
            <Text style={typography.caption}>
              Your standing needs human review.
            </Text>
          ) : null}
        </View>
      ) : null}
      {!data.onboardingEligible ? (
        <Text
          accessibilityRole="alert"
          style={[typography.body, { color: colors.warning }]}
        >
          Complete Stripe verification with both payments and payouts enabled
          before switching on.
        </Text>
      ) : null}
      {!isActive ? (
        <Text style={typography.subhead}>
          Choose a location, radius and end time, then go available.
        </Text>
      ) : null}
      <WorkingLocationPicker
        userId={userId}
        mode="available"
        centre={centre}
        onChange={(value) => {
          setCentre(value);
          setLocationError(undefined);
        }}
        savedArea={isActive ? data.session?.approximateArea?.label : undefined}
        disabled={busy}
        error={locationError}
      />
      {isActive && !centre ? (
        <Text style={typography.body}>
          Your saved session location will be kept when you update the radius or
          end time.
        </Text>
      ) : null}
      <Controller
        control={form.control}
        name="radius"
        render={({ field, fieldState }) => (
          <RadiusSlider
            label="Travel radius"
            min={data.config.minRadiusKm}
            max={data.config.maxRadiusKm}
            value={Number(field.value)}
            onCommit={(value) => field.onChange(String(value))}
            disabled={busy}
            error={
              fieldState.error?.message ??
              (!fits.radiusKm
                ? 'Choose a radius within the displayed limits.'
                : undefined)
            }
          />
        )}
      />
      <View style={{ gap: spacing.xs }}>
        <Text style={typography.headline}>Available until</Text>
        <DateTimeFields
          bounds={{ minimum: serverNow, maximum }}
          labelPrefix="End"
          testIdPrefix="availability-end"
          hint={`Up to ${data.config.maxHours} hours from now.`}
          value={values.end || null}
          disabled={busy}
          error={
            form.formState.errors.end?.message ??
            (!fits.availableUntil
              ? 'Choose an end time in the future within the displayed limit.'
              : undefined)
          }
          onChange={(end) => {
            form.clearErrors('end');
            form.setValue('end', end, { shouldDirty: true });
          }}
        />
      </View>
      <Button
        label={isActive ? 'Update session' : 'Go available'}
        disabled={!canStart || !valid || busy}
        loading={busy}
        onPress={() => change.mutate(isActive ? 'update' : 'start')}
      />
      {notice ? (
        <Text accessibilityRole="alert" selectable style={typography.body}>
          {notice}
        </Text>
      ) : null}
    </Screen>
  );
}
function SessionDetails({ state }: { state: OwnAvailableNowState }) {
  const { typography } = useTheme();
  const s = state.session;
  if (!s) return null;
  return (
    <View style={{ gap: spacing.sm }}>
      <Text selectable style={typography.body}>
        Area: {s.approximateArea?.label ?? 'Unavailable'}
      </Text>
      <Text selectable style={typography.body}>
        Radius: {s.radiusKm ?? 'Unavailable'} km
      </Text>
      <Text style={typography.body}>
        Location:{' '}
        {s.locationSource === 'gps'
          ? 'GPS'
          : s.locationSource === 'manual'
            ? 'Manual'
            : 'Unavailable'}
      </Text>
      {s.availableUntil ? (
        <>
          <Text selectable style={typography.body}>
            {s.isActive ? 'Ends' : 'Session end time'}:{' '}
            {new Date(s.availableUntil).toLocaleString()}
          </Text>
          {s.isActive ? (
            <Text style={typography.body}>
              {remainingText(s.availableUntil, state.serverNow)}
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
}
