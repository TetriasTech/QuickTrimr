import { BOOKING_TYPE_VALUE } from '@quicktrimr/shared';
import {
  brandAssets,
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  radius,
  Screen,
  sizes,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { DISCOVERY_BROWSE_QUERY_LENGTH } from '@quicktrimr/validation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useIsFocused } from 'expo-router/react-navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Keyboard,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';

import { useClientAddresses } from '@/features/addresses/client-addresses';
import { ClientAddressesScreen } from '@/features/addresses/client-addresses-screen';
import { SERVICE_CATALOGUE_PAGE_SIZE } from '@/features/services/service-catalogue';
import { ServiceIcon } from '@/features/services/service-icon';
import { useMobileSession } from '@/features/session/session-provider';
import { EdgeFunctionError } from '@/lib/api/invoke-edge-function';
import { queryKeys } from '@/lib/query/query-keys';
import { useBookingDraftStore } from '@/stores/booking-draft-store';

import { discoveryApi } from './discovery-api';
import { DiscoveryHomeCard } from './discovery-home-card';

import type { BookingType } from '@quicktrimr/shared';
import type { DiscoveryBrowseCard } from '@quicktrimr/validation';

const searchDebounceMs = 300;
const barberKey = (barber: DiscoveryBrowseCard) => barber.barberId;
const whenOptions = [
  { label: 'Any time', value: null },
  { label: 'Now', value: BOOKING_TYPE_VALUE.AVAILABLE_NOW },
  { label: 'Later', value: BOOKING_TYPE_VALUE.SCHEDULED },
] as const;

export function DiscoveryHomeScreen({
  userId,
  photoBaseUrl,
  onSelectBarber,
  onNotifications,
}: {
  userId: string;
  photoBaseUrl: string;
  onSelectBarber: (barber: DiscoveryBrowseCard, addressId: string) => void;
  onNotifications: () => void;
}) {
  const { brand, colors, typography } = useTheme();
  const { width } = useWindowDimensions();
  const { supabase } = useMobileSession();
  const active = useIsFocused();
  const api = useMemo(() => discoveryApi(supabase, userId), [supabase, userId]);
  const addressId = useBookingDraftStore((draft) => draft.selectedAddressId);
  const patchDraft = useBookingDraftStore((draft) => draft.patchDraft);
  const [locationOpen, setLocationOpen] = useState(false);
  const [addressScreen, setAddressScreen] = useState<
    'manage' | 'current' | null
  >(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [bookingType, setBookingType] = useState<BookingType | null>(null);
  const [whenOpen, setWhenOpen] = useState(false);
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const term = input.trim();

  useEffect(() => {
    if (term === search) return;
    const timeout = setTimeout(() => setSearch(term), searchDebounceMs);
    return () => clearTimeout(timeout);
  }, [term, search]);

  const addresses = useClientAddresses(
    supabase,
    userId,
    active && locationOpen,
  );
  const categories = useInfiniteQuery({
    queryKey: queryKeys.discovery.categories(userId),
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => api.categories(pageParam, signal),
    getNextPageParam: (last, pages) =>
      last.length === SERVICE_CATALOGUE_PAGE_SIZE
        ? pages.length * SERVICE_CATALOGUE_PAGE_SIZE
        : undefined,
    retry: false,
  });
  const browse = useQuery({
    queryKey: queryKeys.discovery.home(userId, {
      addressId,
      categoryId,
      bookingType,
      search,
    }),
    queryFn: ({ signal }) =>
      api.browse(
        {
          ...(addressId ? { addressId } : {}),
          ...(categoryId ? { serviceCategoryId: categoryId } : {}),
          ...(bookingType ? { bookingType } : {}),
          ...(search ? { query: search } : {}),
        },
        signal,
      ),
    enabled: active && !addressScreen && term === search,
    // Carry the location label across filter changes for the same address.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[3].addressId === addressId ? previous : undefined,
    retry: false,
  });

  const addressError =
    browse.error instanceof EdgeFunctionError
      ? browse.error.response.fields?.addressId
      : undefined;
  const address = browse.data?.address;
  // While a text filter settles, keep the location label but clear stale matches.
  const results =
    term === search && !browse.isPlaceholderData && !addressError
      ? browse.data
      : undefined;
  const matchingAddress = results?.address;
  const shownAddress = addressError ? null : address;
  const locationLabel = shownAddress
    ? `${shownAddress.suburb}, ${shownAddress.state}`
    : 'Choose a location';
  const portraitWidth = Math.min(
    190,
    Math.max(138, (width - 2 * spacing.lg) / 2.1),
  );
  const offline = browse.fetchStatus === 'paused';
  const whenLabel =
    whenOptions.find(({ value }) => value === bookingType)?.label ?? 'Any time';

  function chooseLocation(id: string) {
    patchDraft({ selectedAddressId: id, selectedBarberId: null });
    setAddressScreen(null);
    setLocationOpen(false);
  }

  function selectBarber(barber: DiscoveryBrowseCard) {
    if (matchingAddress) onSelectBarber(barber, matchingAddress.id);
  }

  function openAddressScreen(mode: 'manage' | 'current') {
    Keyboard.dismiss();
    setLocationOpen(false);
    setAddressScreen(mode);
  }

  if (addressScreen) {
    return (
      <ClientAddressesScreen
        userId={userId}
        onBack={() => setAddressScreen(null)}
        onSelect={chooseLocation}
        startWithCurrentLocation={addressScreen === 'current'}
      />
    );
  }

  const header = (
    <View style={{ gap: spacing.lg }}>
      <View style={{ gap: spacing.sm }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.sm,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Service address, ${locationLabel}`}
            accessibilityState={{ expanded: locationOpen }}
            onPress={() => {
              Keyboard.dismiss();
              setWhenOpen(false);
              setLocationOpen(!locationOpen);
            }}
            style={{
              alignSelf: 'flex-start',
              flexShrink: 1,
              minHeight: sizes.controlSmall,
              justifyContent: 'center',
            }}
          >
            <Text style={typography.eyebrow}>YOUR LOCATION</Text>
            <Text style={typography.headline}>
              {locationLabel} {locationOpen ? '⌃' : '⌄'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Notifications"
            onPress={() => {
              Keyboard.dismiss();
              onNotifications();
            }}
            style={({ pressed }) => ({
              alignItems: 'center',
              justifyContent: 'center',
              width: sizes.controlSmall,
              height: sizes.controlSmall,
              borderRadius: radius.full,
              backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
            })}
          >
            <Image
              accessible={false}
              source={brandAssets.bellIcon}
              tintColor={colors.text}
              style={{ width: sizes.iconMedium, height: sizes.iconMedium }}
            />
          </Pressable>
        </View>
        {locationOpen ? (
          <View
            style={{
              gap: spacing.xs,
              padding: spacing.sm,
              backgroundColor: colors.surface,
              borderRadius: radius.md,
            }}
          >
            {addresses.isPending ? (
              <LoadingState message="Loading saved addresses…" />
            ) : null}
            {addresses.isError ? (
              <ErrorState
                message="Could not load saved addresses."
                onRetry={() => addresses.refetch().catch(() => undefined)}
              />
            ) : null}
            {addresses.data?.pages
              .flatMap((page) => page.addresses)
              .map((saved) => (
                <Button
                  key={saved.id}
                  label={`${saved.label} · ${saved.suburb}`}
                  variant={
                    shownAddress?.id === saved.id ? 'highlight' : 'secondary'
                  }
                  size="small"
                  accessibilityState={{
                    selected: shownAddress?.id === saved.id,
                  }}
                  onPress={() => chooseLocation(saved.id)}
                />
              ))}
            {addresses.hasNextPage ? (
              <Button
                label="More addresses"
                variant="ghost"
                size="small"
                loading={addresses.isFetchingNextPage}
                onPress={() => addresses.fetchNextPage().catch(() => undefined)}
              />
            ) : null}
            <Button
              label="Use current location"
              variant="ghost"
              size="small"
              onPress={() => openAddressScreen('current')}
            />
            <Button
              label="Add or manage addresses"
              variant="ghost"
              size="small"
              onPress={() => openAddressScreen('manage')}
            />
          </View>
        ) : null}
      </View>

      <Text accessibilityRole="header" style={typography.hero}>
        Find your next{'\n'}
        <Text
          style={{
            color: colors.accent,
            ...(colors.background === brand.palette.ivory
              ? { backgroundColor: brand.palette.citrus }
              : {}),
          }}
        >
          fresh cut.
        </Text>
      </Text>

      <View
        style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}
      >
        <View
          style={{
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.surface,
            borderRadius: radius.md,
            paddingLeft: spacing.md,
            gap: spacing.sm,
            minHeight: sizes.controlMedium,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <View
            importantForAccessibility="no"
            style={{
              width: 15,
              height: 15,
              borderRadius: radius.full,
              borderWidth: 2,
              borderColor: colors.textMuted,
              marginEnd: spacing.xs,
            }}
          >
            <View
              style={{
                position: 'absolute',
                width: 7,
                height: 2,
                backgroundColor: colors.textMuted,
                right: -5,
                bottom: -2,
                transform: [{ rotate: '45deg' }],
              }}
            />
          </View>
          <TextInput
            accessibilityLabel="Search barbers or services"
            placeholder="Search barbers or services"
            placeholderTextColor={colors.textMuted}
            returnKeyType="search"
            autoCorrect={false}
            maxLength={DISCOVERY_BROWSE_QUERY_LENGTH}
            style={[
              typography.body,
              { flex: 1, minHeight: sizes.controlMedium },
            ]}
            value={input}
            onChangeText={setInput}
            onSubmitEditing={() => setSearch(term)}
          />
          {input ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              onPress={() => {
                setInput('');
                setSearch('');
              }}
              style={{
                width: sizes.controlSmall,
                minHeight: sizes.controlSmall,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={typography.title}>×</Text>
            </Pressable>
          ) : null}
        </View>
        <Button
          label={`${bookingType ? whenLabel : 'When'} ${whenOpen ? '⌃' : '⌄'}`}
          accessibilityLabel={`When, ${whenLabel}`}
          accessibilityState={{ expanded: whenOpen }}
          variant="highlight"
          size="small"
          style={{ minHeight: sizes.controlMedium }}
          onPress={() => {
            Keyboard.dismiss();
            setLocationOpen(false);
            setWhenOpen(!whenOpen);
          }}
        />
      </View>
      {whenOpen ? (
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'flex-end',
            flexWrap: 'wrap',
            gap: spacing.sm,
          }}
        >
          {whenOptions.map(({ label, value }) => (
            <Button
              key={label}
              label={label}
              size="small"
              variant={bookingType === value ? 'highlight' : 'secondary'}
              accessibilityState={{ selected: bookingType === value }}
              onPress={() => {
                setBookingType(value);
                setWhenOpen(false);
              }}
            />
          ))}
        </View>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {[
            { id: null, displayName: 'All', slug: 'all' },
            ...(categories.data?.pages.flat() ?? []),
          ].map((category) => {
            const selected = categoryId === category.id;
            const color = selected ? colors.onAccent : colors.text;
            return (
              <Pressable
                key={category.id ?? 'all'}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => setCategoryId(category.id)}
                style={({ pressed }) => ({
                  alignItems: 'center',
                  flexDirection: 'row',
                  minHeight: sizes.controlSmall,
                  paddingHorizontal: spacing.md,
                  gap: spacing.sm,
                  borderRadius: radius.full,
                  backgroundColor: selected
                    ? colors.accent
                    : colors.surfaceMuted,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <ServiceIcon
                  service={category.slug ?? category.displayName}
                  color={color}
                />
                <Text
                  style={[typography.caption, { color, fontWeight: '700' }]}
                >
                  {category.displayName}
                </Text>
              </Pressable>
            );
          })}
          {categories.hasNextPage ? (
            <Button
              label="More services"
              variant="secondary"
              size="small"
              loading={categories.isFetchingNextPage}
              onPress={() => categories.fetchNextPage().catch(() => undefined)}
            />
          ) : null}
          {categories.isError ? (
            <Button
              label="Reload services"
              variant="secondary"
              size="small"
              onPress={() => categories.refetch().catch(() => undefined)}
            />
          ) : null}
        </View>
      </ScrollView>

      {browse.isError || offline ? (
        <ErrorState
          message={
            addressError ??
            (offline
              ? 'You’re offline. Reconnect to find barbers.'
              : 'Could not refresh barbers. Try again.')
          }
          onRetry={
            addressError
              ? () => setLocationOpen(true)
              : () => browse.refetch().catch(() => undefined)
          }
        />
      ) : results ? (
        matchingAddress ? (
          <>
            <View style={{ gap: spacing.sm }}>
              <Text accessibilityRole="header" style={typography.title}>
                Top rated barbers
              </Text>
              {results.topRated.length ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ gap: spacing.sm }}
                >
                  {results.topRated.map((barber) => (
                    <DiscoveryHomeCard
                      key={barber.barberId}
                      barber={barber}
                      portraitWidth={portraitWidth}
                      photoBaseUrl={photoBaseUrl}
                      onSelect={selectBarber}
                    />
                  ))}
                </ScrollView>
              ) : (
                <Text style={typography.subhead}>
                  No rated barbers match yet.
                </Text>
              )}
            </View>
            <Text accessibilityRole="header" style={typography.title}>
              Near you
            </Text>
          </>
        ) : (
          <EmptyState
            title="Where are you getting a trim?"
            message="Add a service address to find barbers who cover your area."
            action={{
              label: 'Choose a location',
              onPress: () => setLocationOpen(true),
            }}
          />
        )
      ) : (
        <LoadingState
          message={term || categoryId ? 'Finding matches…' : 'Finding barbers…'}
        />
      )}
    </View>
  );
  return (
    <Screen contentContainerStyle={{ flex: 1, padding: 0 }}>
      <FlatList
        testID="discover-home"
        data={results?.nearby ?? []}
        keyExtractor={barberKey}
        renderItem={({ item }) => (
          <DiscoveryHomeCard
            barber={item}
            photoBaseUrl={photoBaseUrl}
            onSelect={selectBarber}
          />
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={
          results?.address && !browse.isError ? (
            bookingType === BOOKING_TYPE_VALUE.AVAILABLE_NOW ? (
              <EmptyState
                message="No barbers available now match your search."
                action={{
                  label: 'See later options',
                  onPress: () => setBookingType(BOOKING_TYPE_VALUE.SCHEDULED),
                }}
              />
            ) : (
              <EmptyState message="No barbers match. Try another name, service or location." />
            )
          ) : null
        }
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshing={browse.isRefetching}
        onRefresh={() => browse.refetch().catch(() => undefined)}
      />
    </Screen>
  );
}
