import {
  getBookingStatusPresentation,
  StatusBadge,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { Pressable, Text, View } from 'react-native';

import type { ReactNode } from 'react';

export function BookingListRow({
  title,
  detail,
  price,
  status,
  openLabel,
  onOpen,
  secondaryAction,
}: {
  title: string;
  detail: string;
  price: string | null;
  status: string;
  openLabel: string;
  onOpen: () => void;
  secondaryAction?: ReactNode;
}) {
  const { typography, colors } = useTheme();
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: colors.border }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          openLabel,
          title,
          detail,
          getBookingStatusPresentation(status).label,
          price,
        ]
          .filter(Boolean)
          .join(', ')}
        onPress={onOpen}
        style={({ pressed }) => ({
          paddingVertical: spacing.compact,
          flexDirection: 'row',
          gap: spacing.sm,
          alignItems: 'center',
          backgroundColor: pressed ? colors.surface : colors.transparent,
        })}
      >
        <View style={{ flex: 1, gap: spacing.xs }}>
          <Text style={typography.headline}>{title}</Text>
          <Text style={typography.subhead}>{detail}</Text>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: spacing.sm,
            }}
          >
            <StatusBadge status={status} />
            {price ? <Text style={typography.caption}>{price}</Text> : null}
          </View>
        </View>
        <Text importantForAccessibility="no" style={typography.subhead}>
          ›
        </Text>
      </Pressable>
      {secondaryAction}
    </View>
  );
}
