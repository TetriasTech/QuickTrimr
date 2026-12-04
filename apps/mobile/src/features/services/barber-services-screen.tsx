import { Host, Switch } from '@expo/ui';
import {
  audPriceText,
  parseAudPrice,
  servicePriceFits,
} from '@quicktrimr/domain';
import { barberPhotoLimits } from '@quicktrimr/shared';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  TextInput,
  radius,
  sizes,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import {
  upsertBarberServiceRequestSchema,
  type BarberServiceCatalogueEntry,
} from '@quicktrimr/validation';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useState } from 'react';
import {
  Controller,
  FormProvider,
  useForm,
  useFormContext,
  useWatch,
} from 'react-hook-form';
import { FlatList, Pressable, Text, View } from 'react-native';

import { SignOutButton } from '@/features/auth/screens/sign-out-button';
import { pickProfileJpeg } from '@/features/onboarding/pick-profile-jpeg';
import { useMobileSession } from '@/features/session/session-provider';
import { EdgeFunctionError } from '@/lib/api/invoke-edge-function';
import { queryKeys } from '@/lib/query/query-keys';

import {
  barberServicesApi,
  SERVICE_CATALOGUE_PAGE_SIZE,
} from './barber-services-api';
import { ServiceIcon } from './service-icon';

import type { ReactNode } from 'react';

type Values = { enabled: boolean; priceText: string };
type Fields = { services: Record<string, Values> };
type Service = BarberServiceCatalogueEntry['services'][number];
type Save = { category: BarberServiceCatalogueEntry; values: Values };
const valuesFor = (service?: Service): Values => ({
  enabled: Boolean(service && service.archivedAt === null),
  priceText: service ? audPriceText(service.priceCents) : '',
});

export function BarberServicesScreen({
  userId,
  setupHeader,
  onEditProfile,
  onContinue,
  hasSavedService = false,
}: {
  userId: string;
  setupHeader?: ReactNode;
  onEditProfile?: () => void;
  onContinue?: () => void;
  hasSavedService?: boolean;
}) {
  const { colors, typography } = useTheme();
  const [expandedCategory, setExpandedCategory] = useState<string>();
  const { supabase } = useMobileSession();
  const cache = useQueryClient();
  const api = barberServicesApi(supabase, userId);
  const key = queryKeys.onboarding.barberServices(userId);
  // One form retains drafts when virtualized category rows scroll off screen.
  const form = useForm<Fields>({
    defaultValues: { services: {} },
    shouldUnregister: false,
  });
  const query = useInfiniteQuery({
    queryKey: key,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => api.page(pageParam, signal),
    getNextPageParam: (page, pages) =>
      page.length === SERVICE_CATALOGUE_PAGE_SIZE
        ? pages.length * SERVICE_CATALOGUE_PAGE_SIZE
        : undefined,
    gcTime: 0,
  });
  const photo = useMutation({
    async mutationFn(serviceId: string) {
      const uri = await pickProfileJpeg(barberPhotoLimits.maxPixelsPerSide);
      return uri ? api.uploadPhoto(serviceId, uri) : null;
    },
    onSuccess(photoUrl, serviceId) {
      if (!photoUrl) return;
      cache.setQueryData<InfiniteData<BarberServiceCatalogueEntry[]>>(
        key,
        (old) =>
          old && {
            ...old,
            pages: old.pages.map((page) =>
              page.map((row) =>
                row.services[0]?.id === serviceId
                  ? { ...row, services: [{ ...row.services[0], photoUrl }] }
                  : row,
              ),
            ),
          },
      );
    },
  });
  const save = useMutation({
    async mutationFn({ category, values }: Save) {
      if (values.enabled) {
        const priceCents = parseAudPrice(values.priceText);
        if (priceCents === null || !servicePriceFits(priceCents, category))
          throw new Error('Invalid price.');
        return api.upsert(
          upsertBarberServiceRequestSchema.parse({
            serviceCategoryId: category.id,
            priceCents,
            enabled: true,
          }),
        );
      }
      const service = category.services[0];
      if (!service) throw new Error('No service to archive.');
      const archived = await api.archive(service.id);
      return { ...service, archivedAt: archived.archivedAt, enabled: false };
    },
    onSuccess(service, { category }) {
      form.resetField(`services.${category.id}.priceText`, {
        defaultValue: audPriceText(service.priceCents),
      });
      form.resetField(`services.${category.id}.enabled`, {
        defaultValue: service.enabled,
      });
      form.clearErrors(`services.${category.id}`);
      cache.setQueryData<InfiniteData<BarberServiceCatalogueEntry[]>>(
        key,
        (old) =>
          old
            ? {
                ...old,
                pages: old.pages.map((page) =>
                  page.map((row) =>
                    row.id === category.id
                      ? {
                          ...row,
                          services: [
                            {
                              id: service.id,
                              serviceCategoryId: service.serviceCategoryId,
                              priceCents: service.priceCents,
                              archivedAt: service.archivedAt,
                              ...(row.services[0]?.photoUrl
                                ? { photoUrl: row.services[0].photoUrl }
                                : {}),
                            },
                          ],
                        }
                      : row,
                  ),
                ),
              }
            : old,
      );
    },
    onError(error, { category }) {
      if (
        error instanceof EdgeFunctionError &&
        error.response.fields?.priceCents
      )
        form.setError(`services.${category.id}.priceText`, {
          message: error.response.fields.priceCents,
        });
      // Refresh changed category bounds without resetting the barber's draft.
      if (error instanceof EdgeFunctionError && error.status === 422)
        cache.invalidateQueries({ queryKey: key }).catch(() => undefined);
    },
  });
  function submit(category: BarberServiceCatalogueEntry) {
    if (save.isPending || photo.isPending) return;
    const values = form.getValues(`services.${category.id}`);
    form.clearErrors(`services.${category.id}`);
    if (values.enabled) {
      const cents = parseAudPrice(values.priceText);
      const message =
        cents === null
          ? 'Enter dollars and cents, for example 45.50.'
          : !servicePriceFits(cents, category)
            ? `Enter a price between A$${audPriceText(category.minPriceCents)} and A$${audPriceText(category.maxPriceCents)}.`
            : null;
      if (message) {
        form.setError(`services.${category.id}.priceText`, { message });
        return;
      }
    }
    save.mutate({ category, values });
  }
  if (query.data === undefined)
    return (
      <Screen>
        {query.isError || query.fetchStatus === 'paused' ? (
          <ErrorState
            message={
              query.fetchStatus === 'paused'
                ? 'Connect to the internet to load services.'
                : 'Could not load services and prices.'
            }
            onRetry={() => {
              query.refetch().catch(() => undefined);
            }}
          />
        ) : (
          <LoadingState message="Loading services and prices…" />
        )}
      </Screen>
    );
  const categories = [
    ...new Map(query.data.pages.flat().map((c) => [c.id, c])).values(),
  ];
  const hasActiveService = categories.some(
    (c) => c.services[0]?.archivedAt === null,
  );
  return (
    <FormProvider {...form}>
      <Screen
        edges={
          onContinue
            ? ['top', 'left', 'right', 'bottom']
            : ['left', 'right', 'bottom']
        }
        contentContainerStyle={{ flex: 1, padding: 0 }}
      >
        <FlatList
          data={categories}
          keyExtractor={(category) => category.id}
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}
          refreshing={query.isRefetching && !query.isFetchingNextPage}
          onRefresh={() => {
            query.refetch().catch(() => undefined);
          }}
          ListHeaderComponent={
            <View style={{ gap: spacing.md }}>
              {setupHeader}
              {onEditProfile && (
                <Button
                  label="Back to profile"
                  size="small"
                  variant="ghost"
                  onPress={onEditProfile}
                  disabled={save.isPending || photo.isPending}
                />
              )}

              {onContinue ? (
                <>
                  <Text accessibilityRole="header" style={typography.title}>
                    Services & prices
                  </Text>
                  <Text style={typography.subhead}>
                    Save a service and price to continue. You can edit your menu
                    later.
                  </Text>
                </>
              ) : (
                <Text selectable style={typography.subhead}>
                  Price changes do not affect existing bookings.
                </Text>
              )}
              {query.isError ? (
                <ErrorState
                  message="Could not refresh services. Your edits are still here."
                  onRetry={() => {
                    query.refetch().catch(() => undefined);
                  }}
                />
              ) : null}
              {categories.length > 0 &&
              !query.hasNextPage &&
              !hasActiveService ? (
                <EmptyState message="No services enabled yet. Choose a service below and save your price." />
              ) : null}
            </View>
          }
          renderItem={({ item }) => (
            <ServiceRow
              category={item}
              expanded={expandedCategory === item.id}
              onToggle={() =>
                setExpandedCategory((id) =>
                  id === item.id ? undefined : item.id,
                )
              }
              busy={save.isPending || photo.isPending}
              saving={save.isPending && save.variables.category.id === item.id}
              onSave={() => submit(item)}
              saveError={save.isError && save.variables.category.id === item.id}
              saved={save.isSuccess && save.variables.category.id === item.id}
              onPhoto={(id) => photo.mutate(id)}
              photoSaving={
                photo.isPending && photo.variables === item.services[0]?.id
              }
              photoError={
                photo.isError && photo.variables === item.services[0]?.id
              }
            />
          )}
          ListEmptyComponent={
            <EmptyState
              message="No service categories are available yet. Services must be priced before you can appear in search."
              action={{
                label: 'Refresh services',
                onPress: () => {
                  query.refetch().catch(() => undefined);
                },
              }}
            />
          }
          ListFooterComponent={
            <View style={{ gap: spacing.sm }}>
              {query.hasNextPage ? (
                <Button
                  label="More services"
                  variant="secondary"
                  size="small"
                  loading={query.isFetchingNextPage}
                  onPress={() => {
                    query.fetchNextPage().catch(() => undefined);
                  }}
                />
              ) : null}
              {onContinue && <SignOutButton />}
            </View>
          }
        />
        {onContinue && (
          <View
            style={{
              paddingHorizontal: spacing.md,
              paddingTop: spacing.sm,
              borderTopWidth: 1,
              borderTopColor: colors.border,
            }}
          >
            <Button
              label="Continue to identity & payouts"
              size="medium"
              onPress={onContinue}
              disabled={
                !(hasActiveService || (hasSavedService && query.hasNextPage)) ||
                save.isPending ||
                photo.isPending
              }
            />
          </View>
        )}
      </Screen>
    </FormProvider>
  );
}

function ServiceRow({
  category,
  expanded,
  onToggle,
  busy,
  saving,
  onSave,
  saveError,
  saved,
  onPhoto,
  photoSaving,
  photoError,
}: {
  category: BarberServiceCatalogueEntry;
  expanded: boolean;
  onToggle: () => void;
  busy: boolean;
  saving: boolean;
  onSave: () => void;
  saveError: boolean;
  saved: boolean;
  onPhoto: (id: string) => void;
  photoSaving: boolean;
  photoError: boolean;
}) {
  const { colors, typography } = useTheme();
  const { control } = useFormContext<Fields>();
  const service = category.services[0];
  const original = valuesFor(service);
  const enabledName = `services.${category.id}.enabled` as const;
  const priceName = `services.${category.id}.priceText` as const;
  const enabled = useWatch({
    control,
    name: enabledName,
    defaultValue: original.enabled,
  });
  const priceText = useWatch({
    control,
    name: priceName,
    defaultValue: original.priceText,
  });
  const dirty =
    enabled !== original.enabled || priceText !== original.priceText;
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: colors.border }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Edit ${category.displayName}`}
        accessibilityState={{ expanded, disabled: busy }}
        disabled={busy}
        onPress={onToggle}
        style={({ pressed }) => ({
          minHeight: sizes.controlMedium,
          paddingVertical: spacing.compact,
          gap: spacing.sm,
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: pressed ? colors.surface : colors.transparent,
        })}
      >
        <ServiceIcon service={category.slug} color={colors.textMuted} />
        <View style={{ flex: 1 }}>
          <Text style={typography.headline}>{category.displayName}</Text>
          <Text style={typography.caption}>
            {original.enabled && service
              ? `A$${audPriceText(service.priceCents)}`
              : 'Off'}
            {dirty ? ' · Unsaved changes' : ''}
          </Text>
        </View>
        <Text importantForAccessibility="no" style={typography.subhead}>
          {expanded ? '⌃' : '⌄'}
        </Text>
      </Pressable>
      {expanded ? (
        <View style={{ gap: spacing.sm, paddingBottom: spacing.md }}>
          {category.description ? (
            <Text style={typography.subhead}>{category.description}</Text>
          ) : null}
          <Controller
            name={enabledName}
            control={control}
            defaultValue={original.enabled}
            render={({ field }) => (
              <Host seedColor={colors.accent} matchContents>
                <Switch
                  label={`Offer ${category.displayName}`}
                  value={field.value}
                  disabled={busy}
                  onValueChange={field.onChange}
                />
              </Host>
            )}
          />
          <Text
            selectable
            style={[typography.caption, { color: colors.textMuted }]}
          >
            Allowed: A${audPriceText(category.minPriceCents)}–A$
            {audPriceText(category.maxPriceCents)}
          </Text>
          <Controller
            name={priceName}
            control={control}
            defaultValue={original.priceText}
            render={({ field, fieldState }) => (
              <TextInput
                label={`${category.displayName} price (A$)`}
                style={{
                  minHeight: sizes.controlSmall,
                  borderRadius: radius.sm,
                }}
                value={field.value}
                onChangeText={field.onChange}
                onBlur={field.onBlur}
                editable={enabled && !busy}
                keyboardType="decimal-pad"
                placeholder="Enter your price"
                error={fieldState.error?.message}
              />
            )}
          />
          <Button
            label={
              enabled
                ? `Save ${category.displayName} price`
                : `Disable ${category.displayName}`
            }
            variant={enabled ? 'primary' : 'secondary'}
            size="small"
            style={{ alignSelf: 'flex-start' }}
            disabled={busy || !dirty || (!enabled && !category.services[0])}
            loading={saving}
            onPress={onSave}
          />
          {enabled && service?.archivedAt === null && (
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: spacing.sm,
              }}
            >
              {service.photoUrl && (
                <Image
                  source={{ uri: service.photoUrl }}
                  accessibilityLabel={`${category.displayName} example`}
                  contentFit="cover"
                  cachePolicy="none"
                  style={{
                    width: sizes.avatarMedium,
                    height: sizes.avatarMedium,
                    borderRadius: radius.md,
                    backgroundColor: colors.surfaceMuted,
                  }}
                />
              )}
              <Button
                label={
                  service.photoUrl
                    ? 'Replace service photo'
                    : 'Add service photo'
                }
                accessibilityLabel={`${service.photoUrl ? 'Replace' : 'Add'} photo for ${category.displayName}`}
                variant="ghost"
                size="small"
                disabled={busy}
                loading={photoSaving}
                onPress={() => onPhoto(service.id)}
              />
              {photoError && (
                <Text
                  accessibilityRole="alert"
                  style={{ color: colors.danger }}
                >
                  Could not save your service photo. Try another image.
                </Text>
              )}
            </View>
          )}
          {saveError ? (
            <Text
              selectable
              accessibilityRole="alert"
              style={{ color: colors.danger }}
            >
              Could not save this service. Your price is still here; check it
              and try again.
            </Text>
          ) : null}
          {saved && !dirty ? (
            <Text
              selectable
              accessibilityLiveRegion="polite"
              style={typography.caption}
            >
              Service saved.
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
