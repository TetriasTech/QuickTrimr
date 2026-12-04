import { zodResolver } from '@hookform/resolvers/zod';
import {
  Button,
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
  clientAddressFieldsSchema,
  minimumAddressSearchLength,
  type ClientAddressFields,
  type ClientAddressCandidate,
  type SavedClientAddress,
} from '@quicktrimr/validation';
import { skipToken, useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Keyboard, Linking, Text, View } from 'react-native';

import {
  CurrentLocationError,
  currentWorkingPoint,
} from '@/features/locations/current-working-point';
import { useMobileSession } from '@/features/session/session-provider';
import { EdgeFunctionError } from '@/lib/api/invoke-edge-function';
import { queryKeys } from '@/lib/query/query-keys';

import { AddressRow } from './address-row';
import {
  clientAddressOperation,
  formatClientAddress,
} from './client-addresses';

const addressFields = [
  { name: 'label', label: 'Address label', placeholder: 'Home' },
  { name: 'line1', label: 'Street address', placeholder: '12 Smith Street' },
  { name: 'unit', label: 'Unit or apartment (optional)', placeholder: '4B' },
  { name: 'suburb', label: 'Suburb or locality' },
  {
    name: 'state',
    label: 'State or territory',
    placeholder: 'NSW',
    maxLength: 3,
  },
  {
    name: 'postcode',
    label: 'Postcode',
    keyboardType: 'number-pad',
    maxLength: 4,
  },
  {
    name: 'accessNotes',
    label: 'Access notes (optional)',
    placeholder: 'Use the side entrance',
    multiline: true,
  },
] as const;

export function ClientAddressForm({
  userId,
  address,
  onBack,
  onSaved,
  initialUseLocation = false,
  edges,
  onRemove,
  removing = false,
  removeError = false,
}: {
  userId: string;
  address: SavedClientAddress | null;
  onBack: () => void;
  onSaved: (onboardingComplete: boolean, saved: SavedClientAddress) => void;
  initialUseLocation?: boolean;
  edges?: readonly ('top' | 'right' | 'bottom' | 'left')[];
  onRemove?: () => void;
  removing?: boolean;
  removeError?: boolean;
}) {
  const { colors, typography } = useTheme();
  const { supabase } = useMobileSession();
  const [showFields, setShowFields] = useState(address !== null);
  const [selected, setSelected] = useState<ClientAddressCandidate>();
  const [addressLocked, setAddressLocked] = useState(address !== null);
  const [text, setText] = useState('');
  const [searchText, setSearchText] = useState('');

  const { control, reset, handleSubmit, setError, getValues } =
    useForm<ClientAddressFields>({
      resolver: zodResolver(clientAddressFieldsSchema),
      defaultValues: {
        label: address?.label ?? '',
        line1: address?.line1 ?? '',
        unit: address?.unit ?? '',
        suburb: address?.suburb ?? '',
        ...(address && { state: address.state }),
        postcode: address?.postcode ?? '',
        accessNotes: address?.accessNotes ?? '',
      },
    });

  useEffect(() => {
    const debounce = setTimeout(() => setSearchText(text.trim()), 300);
    return () => clearTimeout(debounce);
  }, [text]);

  const search = useQuery({
    queryKey: queryKeys.addresses.search(userId, searchText),
    queryFn:
      !showFields && searchText.length >= minimumAddressSearchLength
        ? ({ signal }) =>
            clientAddressOperation<'search'>(
              supabase,
              userId,
              { operation: 'search', query: searchText },
              signal,
            )
        : skipToken,
    retry: false,
    gcTime: 0,
  });

  const locate = useMutation({
    async mutationFn() {
      const point = await currentWorkingPoint({ forAddressSearch: true });
      return clientAddressOperation<'nearby'>(supabase, userId, {
        operation: 'nearby',
        lat: point.lat,
        lng: point.lng,
      });
    },
  });
  const locationIssue =
    locate.error instanceof CurrentLocationError ? locate.error : null;

  const didLocate = useRef(false);
  useEffect(() => {
    if (initialUseLocation && !didLocate.current) {
      didLocate.current = true;
      locate.mutate();
    }
  }, [initialUseLocation, locate]);

  const save = useMutation({
    mutationFn: (fields: ClientAddressFields) =>
      clientAddressOperation<'create' | 'update'>(supabase, userId, {
        ...(address
          ? { operation: 'update', id: address.id }
          : { operation: 'create' }),
        address: fields,
        ...(selected && { directoryId: selected.directoryId }),
      }),
    onSuccess(result) {
      onSaved(result.onboardingComplete, result.address);
    },
    onError(error) {
      if (error instanceof EdgeFunctionError && error.status === 422) {
        const invalidAddress = [
          'line1',
          'unit',
          'suburb',
          'state',
          'postcode',
        ].some((key) => error.response.fields?.[key]);
        if (invalidAddress) setAddressLocked(false);
        for (const { name } of addressFields) {
          const message = error.response.fields?.[name];
          if (message) setError(name, { type: 'server', message });
        }
      }
    },
  });

  function chooseCandidate(candidate: ClientAddressCandidate) {
    const { line1, unit, suburb, state, postcode } = candidate;
    reset({ ...getValues(), line1, unit, suburb, state, postcode });
    setSelected(candidate);
    setAddressLocked(true);
    setShowFields(true);
    Keyboard.dismiss();
  }

  const hasCurrentSearch =
    text.trim() === searchText &&
    searchText.length >= minimumAddressSearchLength;
  const searchResult = hasCurrentSearch ? search.data : undefined;
  const nearbyResult = locate.data;
  const candidates = locate.isPending
    ? []
    : searchResult
      ? searchResult.candidates
      : !hasCurrentSearch && nearbyResult
        ? nearbyResult.candidates
        : [];
  const submit = handleSubmit((fields) => save.mutate(fields));
  const busy = save.isPending || removing;
  const addressDetails = selected ?? address;
  const fields = addressLocked
    ? addressFields.filter(
        ({ name }) =>
          name === 'label' ||
          name === 'accessNotes' ||
          (name === 'unit' && !addressDetails?.unit),
      )
    : addressFields;

  return (
    <Screen
      scroll
      keyboardShouldPersistTaps="handled"
      {...(edges ? { edges } : {})}
      contentContainerStyle={{
        paddingHorizontal: spacing.inset,
        gap: spacing.md,
      }}
    >
      <View
        style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}
      >
        <Text
          accessibilityRole="header"
          style={[typography.title, { flex: 1 }]}
        >
          {address ? 'Edit address' : 'Add address'}
        </Text>
        <Button
          variant="ghost"
          size="small"
          label="Cancel"
          disabled={busy}
          onPress={onBack}
        />
      </View>
      {showFields ? (
        <>
          {addressLocked && addressDetails ? (
            <View
              style={{
                padding: spacing.compact,
                backgroundColor: colors.surface,
                borderRadius: radius.sm,
                gap: spacing.xs,
              }}
            >
              <Text style={typography.headline}>
                {formatClientAddress(addressDetails)}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                <Button
                  variant="ghost"
                  size="small"
                  label="Edit street details"
                  disabled={busy}
                  onPress={() => setAddressLocked(false)}
                />
                <Button
                  variant="ghost"
                  size="small"
                  label="Find another address"
                  disabled={busy}
                  onPress={() => setShowFields(false)}
                />
              </View>
            </View>
          ) : (
            <Button
              variant="ghost"
              size="small"
              label="Search addresses"
              disabled={busy}
              onPress={() => setShowFields(false)}
            />
          )}
          {fields.map((item) => {
            const { name, ...props } = item;
            return (
              <Controller
                key={name}
                control={control}
                name={name}
                render={({ field, fieldState }) => (
                  <TextInput
                    {...props}
                    value={field.value ?? ''}
                    onBlur={field.onBlur}
                    onChangeText={(value) => {
                      if (
                        [
                          'line1',
                          'unit',
                          'suburb',
                          'state',
                          'postcode',
                        ].includes(name)
                      )
                        setSelected(undefined);
                      field.onChange(
                        name === 'state' ? value.toUpperCase() : value,
                      );
                    }}
                    error={fieldState.error?.message}
                    editable={!busy}
                    style={{
                      minHeight: sizes.controlSmall,
                      borderRadius: radius.sm,
                    }}
                  />
                )}
              />
            );
          })}
          {save.isError &&
            !(
              save.error instanceof EdgeFunctionError &&
              save.error.status === 422 &&
              !save.error.response.fields?._request
            ) && (
              <Text
                accessibilityRole="alert"
                style={[typography.body, { color: colors.danger }]}
              >
                {save.error instanceof EdgeFunctionError &&
                save.error.status === 409
                  ? 'This address was archived. Go back to refresh your saved addresses.'
                  : 'Could not save the address. Your entries are still here.'}
              </Text>
            )}
          <Button
            label="Save address"
            loading={save.isPending}
            disabled={removing}
            size="medium"
            onPress={() => {
              submit().catch(() => undefined);
            }}
          />
          {onRemove ? (
            <>
              <Button
                label="Remove address"
                size="small"
                variant="ghost"
                disabled={save.isPending}
                loading={removing}
                onPress={onRemove}
              />
              {removeError ? (
                <Text
                  accessibilityRole="alert"
                  style={[typography.caption, { color: colors.danger }]}
                >
                  Could not remove this address. Please try again.
                </Text>
              ) : null}
            </>
          ) : null}
        </>
      ) : (
        <>
          <TextInput
            label="Search Australian addresses"
            placeholder="Street and suburb"
            autoCorrect={false}
            returnKeyType="search"
            style={{ minHeight: sizes.controlMedium, borderRadius: radius.sm }}
            value={text}
            editable={!locate.isPending}
            onChangeText={(value) => {
              locate.reset();
              setText(value);
            }}
          />
          <View
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}
          >
            <Button
              variant="ghost"
              size="small"
              label="Use current location"
              loading={locate.isPending}
              onPress={() => {
                Keyboard.dismiss();
                setText('');
                setSearchText('');
                locate.mutate();
              }}
            />
            <Button
              variant="ghost"
              size="small"
              label="Enter manually"
              onPress={() => {
                setAddressLocked(false);
                setShowFields(true);
              }}
            />
          </View>
          {hasCurrentSearch && search.isFetching && (
            <LoadingState message="Searching addresses…" />
          )}
          {hasCurrentSearch && search.isError && (
            <ErrorState
              message="Could not search addresses. Try again or enter the address manually."
              onRetry={() => {
                search.refetch().catch(() => undefined);
              }}
            />
          )}
          {locate.isError && (
            <>
              <Text accessibilityRole="alert" style={typography.body}>
                {locationIssue?.message ??
                  'Couldn’t look up addresses. Try again or enter the address manually.'}
              </Text>
              {locationIssue?.offerSettings && (
                <Button
                  label="Open location settings"
                  variant="secondary"
                  onPress={() => Linking.openSettings().catch(() => undefined)}
                />
              )}
            </>
          )}
          {((hasCurrentSearch && search.isSuccess) ||
            (!hasCurrentSearch && nearbyResult)) &&
            !candidates.length && (
              <Text style={typography.body}>
                {hasCurrentSearch
                  ? 'No addresses found. Try a different search or enter it manually.'
                  : 'No Australian addresses were found for this location. Search for your address or enter it manually.'}
              </Text>
            )}
          <View>
            {candidates.map((candidate) => (
              <AddressRow
                key={candidate.directoryId}
                title={
                  candidate.unit
                    ? `${candidate.unit}/${candidate.line1}`
                    : candidate.line1
                }
                detail={`${candidate.suburb} ${candidate.state} ${candidate.postcode}`}
                onPress={() => chooseCandidate(candidate)}
              />
            ))}
          </View>
        </>
      )}
      <Text style={typography.caption}>
        Incorporates or developed using G-NAF © Geoscape Australia, licensed by
        the Commonwealth of Australia under the Open Geo-coded National Address
        File End User Licence Agreement.
      </Text>
    </Screen>
  );
}
