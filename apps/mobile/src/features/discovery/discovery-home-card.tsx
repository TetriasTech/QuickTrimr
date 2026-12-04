import { radius, sizes, spacing, useTheme } from '@quicktrimr/ui';
import { formatAudCents } from '@quicktrimr/ui/presentation';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  publicProfileInitials,
  publicRatingLabel,
} from '@/features/public-profiles/public-profile-presentation';
import { distanceBandLabels } from '@/lib/presentation/distance';

import type { DiscoveryBrowseCard } from '@quicktrimr/validation';

export function DiscoveryHomeCard({
  barber,
  photoBaseUrl,
  onSelect,
  portraitWidth,
}: {
  barber: DiscoveryBrowseCard;
  photoBaseUrl: string;
  onSelect: (barber: DiscoveryBrowseCard) => void;
  portraitWidth?: number;
}) {
  const { colors, typography } = useTheme();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const isPortrait = portraitWidth !== undefined;
  const price = formatAudCents(barber.priceCents);
  const distance = distanceBandLabels[barber.distanceBand];
  const initials = publicProfileInitials(barber.displayName);
  const photoUrl = barber.photoUrl;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View ${barber.displayName}. ${publicRatingLabel(barber)}. ${barber.serviceName}, ${price}. ${barber.approximateArea.label}, ${distance}.`}
      onPress={() => onSelect(barber)}
      style={({ pressed }) => [
        {
          opacity: pressed ? 0.76 : 1,
        },
        isPortrait
          ? { width: portraitWidth }
          : {
              flexDirection: 'row',
              alignItems: 'center',
              paddingVertical: spacing.compact,
              gap: spacing.compact,
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
            },
      ]}
    >
      <View
        style={[
          {
            backgroundColor: colors.surfaceMuted,
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
          },
          isPortrait
            ? { aspectRatio: 1.18, borderRadius: radius.md }
            : {
                width: sizes.avatarMedium,
                height: sizes.avatarMedium,
                borderRadius: radius.sm,
              },
        ]}
      >
        <Text style={isPortrait ? typography.display : typography.headline}>
          {initials}
        </Text>
        {photoUrl && failedUrl !== photoUrl ? (
          <Image
            accessible={false}
            source={{ uri: new URL(photoUrl, photoBaseUrl).href }}
            contentFit="cover"
            cachePolicy="none"
            style={{ position: 'absolute', width: '100%', height: '100%' }}
            onError={() => setFailedUrl(photoUrl)}
          />
        ) : null}
      </View>
      <View
        style={{
          flex: 1,
          minWidth: 0,
          paddingTop: isPortrait ? spacing.sm : 0,
        }}
      >
        <Text numberOfLines={2} style={typography.headline}>
          {barber.displayName}
        </Text>
        {isPortrait ? (
          <>
            <Text numberOfLines={1} style={typography.caption}>
              <Text style={{ color: colors.accent }}>★ {barber.rating}</Text>
              {' · '}
              {barber.approximateArea.label}
            </Text>
          </>
        ) : (
          <>
            <Text style={typography.caption}>
              {barber.approximateArea.label} · {distance}
            </Text>
            <Text style={typography.caption}>
              {barber.serviceName} · {price}
            </Text>
          </>
        )}
      </View>
      {!isPortrait && barber.rating !== null ? (
        <Text
          style={[
            typography.caption,
            { color: colors.accent, paddingHorizontal: spacing.xs },
          ]}
        >
          ★ {barber.rating}
        </Text>
      ) : null}
    </Pressable>
  );
}
