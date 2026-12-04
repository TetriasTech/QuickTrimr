import { Button, Screen, radius, spacing, useTheme } from '@quicktrimr/ui';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';

type Photo = { id: string; uri: string };

export function PhotoTiles({
  photos,
  label,
  onRemove,
  disabled = false,
}: {
  photos: Photo[];
  label: string;
  onRemove?: (id: string) => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  const [openId, setOpenId] = useState<string>();
  const open = photos.find((photo) => photo.id === openId);
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {photos.map(({ id, uri }, index) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityLabel={`Open ${label} ${index + 1}`}
              onPress={() => setOpenId(id)}
            >
              <Image
                source={{ uri }}
                style={{
                  width: 112,
                  height: 112,
                  backgroundColor: colors.surfaceMuted,
                  borderRadius: radius.md,
                }}
                contentFit="cover"
                cachePolicy="none"
              />
            </Pressable>
          ))}
        </View>
      </ScrollView>
      {open ? (
        <Modal
          visible
          onRequestClose={() => setOpenId(undefined)}
          animationType="fade"
        >
          <Screen>
            <Image
              source={{ uri: open.uri }}
              accessibilityLabel={label}
              style={{ flex: 1 }}
              contentFit="contain"
              cachePolicy="none"
            />
            <Button
              label="Close photo"
              variant="secondary"
              onPress={() => setOpenId(undefined)}
            />
            {onRemove ? (
              <Button
                label="Remove photo"
                variant="destructive"
                disabled={disabled}
                onPress={() => {
                  setOpenId(undefined);
                  onRemove(open.id);
                }}
              />
            ) : null}
          </Screen>
        </Modal>
      ) : null}
    </>
  );
}
