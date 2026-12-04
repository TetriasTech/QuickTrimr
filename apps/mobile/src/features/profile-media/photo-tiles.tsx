import { Button, radius, spacing, useTheme } from '@quicktrimr/ui';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { PhotoPreview, type PreviewPhoto } from './photo-preview';

export function PhotoTiles({
  photos,
  label,
  onRemove,
  disabled = false,
}: {
  photos: PreviewPhoto[];
  label: string;
  onRemove?: (id: string) => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  const [openId, setOpenId] = useState<string>();
  const openIndex = photos.findIndex((photo) => photo.id === openId);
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
      {openIndex >= 0 ? (
        <PhotoPreview
          photos={photos}
          initialIndex={openIndex}
          label={label}
          onClose={() => setOpenId(undefined)}
          renderActions={
            onRemove
              ? ({ id }) => (
                  <Button
                    label="Remove photo"
                    variant="destructive"
                    disabled={disabled}
                    onPress={() => {
                      setOpenId(undefined);
                      onRemove(id);
                    }}
                  />
                )
              : undefined
          }
        />
      ) : null}
    </>
  );
}
