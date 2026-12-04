import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FlatList, Text, View } from 'react-native';

import { useMobileSession } from '@/features/session/session-provider';
import { queryKeys } from '@/lib/query/query-keys';

import { AddressRow } from './address-row';
import { ClientAddressForm } from './client-address-form';
import {
  clientAddressOperation,
  formatClientAddress,
  useClientAddresses,
} from './client-addresses';

import type { SavedClientAddress } from '@quicktrimr/validation';

type Form = { address: SavedClientAddress | null; useLocation?: boolean };

export function ClientAddressesScreen({
  userId,
  onBack,
  onSelect,
  startWithCurrentLocation = false,
  topInset = true,
}: {
  userId: string;
  onBack: () => void;
  onSelect?: (addressId: string) => void;
  startWithCurrentLocation?: boolean;
  topInset?: boolean;
}) {
  const { colors, typography } = useTheme();
  const { supabase } = useMobileSession();
  const cache = useQueryClient();
  const [form, setForm] = useState<Form | undefined>(
    startWithCurrentLocation ? { address: null, useLocation: true } : undefined,
  );
  const [selecting, setSelecting] = useState(Boolean(onSelect));
  const [archiveTarget, setArchiveTarget] = useState<SavedClientAddress>();
  const ownAddresses = queryKeys.addresses.list(userId);
  const addresses = useClientAddresses(supabase, userId);
  const edges = topInset
    ? (['top', 'left', 'right', 'bottom'] as const)
    : (['left', 'right', 'bottom'] as const);

  function refresh(onboardingComplete: boolean) {
    cache.setQueryData<{ onboardingComplete: boolean }>(
      queryKeys.session.profile(userId),
      (profile) => profile && { ...profile, onboardingComplete },
    );
    cache.invalidateQueries({ queryKey: ownAddresses }).catch(() => undefined);
    cache
      .invalidateQueries({
        queryKey: queryKeys.discovery.homeForClient(userId),
      })
      .catch(() => undefined);
  }

  const archive = useMutation({
    mutationFn: (id: string) =>
      clientAddressOperation<'archive'>(supabase, userId, {
        operation: 'archive',
        id,
      }),
    onSuccess(result) {
      refresh(result.onboardingComplete);
      setForm(undefined);
    },
  });
  const rows = addresses.data?.pages.flatMap((page) => page.addresses) ?? [];
  const loadFailed = addresses.isError || addresses.fetchStatus === 'paused';
  const retryAddresses = () => {
    addresses.refetch().catch(() => undefined);
  };
  const open = (address: SavedClientAddress | null, useLocation = false) => {
    archive.reset();
    setForm({ address, useLocation });
  };
  return (
    <>
      {form ? (
        <ClientAddressForm
          userId={userId}
          address={form.address}
          edges={edges}
          onBack={() => setForm(undefined)}
          initialUseLocation={form.useLocation ?? false}
          onSaved={(complete, saved) => {
            setForm(undefined);
            refresh(complete);
            if (selecting) onSelect?.(saved.id);
          }}
          {...(form.address
            ? {
                onRemove: () => setArchiveTarget(form.address ?? undefined),
                removing: archive.isPending,
                removeError: archive.isError,
              }
            : {})}
        />
      ) : (
        <Screen edges={edges} contentContainerStyle={{ flex: 1, padding: 0 }}>
          <FlatList
            data={rows}
            keyExtractor={(address) => address.id}
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{
              paddingHorizontal: spacing.inset,
              paddingBottom: spacing.lg,
            }}
            ListHeaderComponent={
              <View style={{ gap: spacing.sm }}>
                {topInset ? (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: spacing.sm,
                    }}
                  >
                    <Text
                      accessibilityRole="header"
                      style={[typography.title, { flex: 1 }]}
                    >
                      {selecting ? 'Choose a location' : 'Locations'}
                    </Text>
                    <Button
                      label="Back"
                      size="small"
                      variant="ghost"
                      onPress={onBack}
                    />
                  </View>
                ) : null}
                {selecting ? (
                  <Text style={typography.subhead}>
                    Where should your barber come to you?
                  </Text>
                ) : null}
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: spacing.xs,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.border,
                  }}
                >
                  <Text
                    accessibilityRole="header"
                    style={[typography.headline, { flex: 1 }]}
                  >
                    Saved locations
                  </Text>
                  {onSelect && rows.length > 0 ? (
                    <Button
                      label={selecting ? 'Manage' : 'Choose location'}
                      size="small"
                      variant="ghost"
                      onPress={() => setSelecting((value) => !value)}
                    />
                  ) : null}
                  <Button
                    label="+ Add address"
                    accessibilityLabel="Add address"
                    size="small"
                    variant="ghost"
                    onPress={() => open(null)}
                  />
                </View>
                {loadFailed && rows.length > 0 ? (
                  <ErrorState
                    message="Could not refresh your addresses."
                    onRetry={retryAddresses}
                  />
                ) : null}
              </View>
            }
            renderItem={({ item }) => (
              <AddressRow
                title={item.label}
                detail={formatClientAddress(item)}
                action={selecting ? 'Use' : 'Edit'}
                onPress={() => (selecting ? onSelect?.(item.id) : open(item))}
              />
            )}
            ListEmptyComponent={
              loadFailed ? (
                <ErrorState
                  message="Could not load your addresses."
                  onRetry={retryAddresses}
                />
              ) : addresses.isPending ? (
                <LoadingState message="Loading your addresses…" />
              ) : (
                <EmptyState message="No saved locations yet." />
              )
            }
            ListFooterComponent={
              <View style={{ gap: spacing.sm, paddingTop: spacing.sm }}>
                {addresses.hasNextPage ? (
                  <Button
                    label="Load more addresses"
                    variant="ghost"
                    size="small"
                    loading={addresses.isFetchingNextPage}
                    onPress={() => {
                      addresses.fetchNextPage().catch(() => undefined);
                    }}
                  />
                ) : null}
                <AddressRow
                  title="Use current location"
                  detail="Find addresses near you"
                  onPress={() => open(null, true)}
                />
              </View>
            }
          />
        </Screen>
      )}
      <ConfirmDialog
        visible={Boolean(archiveTarget)}
        title="Remove this address?"
        consequence="Existing bookings keep their address."
        confirmLabel="Remove address"
        destructive
        onCancel={() => setArchiveTarget(undefined)}
        onConfirm={() => {
          if (archiveTarget) archive.mutate(archiveTarget.id);
          setArchiveTarget(undefined);
        }}
      />
    </>
  );
}
