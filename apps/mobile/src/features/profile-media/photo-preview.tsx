import { Screen, radius, sizes, spacing, useTheme } from '@quicktrimr/ui';
import { Image } from 'expo-image';
import { useRef, useState } from 'react';
import { FlatList, Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { ReactNode } from 'react';

export type PreviewPhoto = { id: string; uri: string };

export function PhotoPreview({
  photos,
  label,
  initialIndex = 0,
  onClose,
  renderActions,
}: {
  photos: readonly PreviewPhoto[];
  label: string;
  initialIndex?: number;
  onClose: () => void;
  renderActions?: ((photo: PreviewPhoto) => ReactNode) | undefined;
}) {
  const { typography } = useTheme();
  const list = useRef<FlatList<PreviewPhoto>>(null);
  const [width, setWidth] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState(initialIndex);
  const index = Math.min(selectedIndex, photos.length - 1);
  const current = photos[index];
  if (!current) return null;

  const multiple = photos.length > 1;
  function goTo(next: number) {
    if (!list.current || next < 0 || next >= photos.length) return;
    list.current.scrollToIndex({ index: next, animated: false });
    setSelectedIndex(next);
  }

  return (
    <Modal visible onRequestClose={onClose} animationType="fade">
      <SafeAreaProvider>
        <Screen contentContainerStyle={{ flex: 1 }}>
          <View style={{ alignItems: 'flex-end' }}>
            <ViewerButton label="Close photo" glyph="×" onPress={onClose} />
          </View>
          {multiple ? (
            <View
              testID="photo-preview-viewport"
              style={{ flex: 1 }}
              onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
            >
              {width > 0 ? (
                <FlatList
                  key={width}
                  ref={list}
                  testID="photo-preview-pager"
                  horizontal
                  pagingEnabled
                  bounces={false}
                  showsHorizontalScrollIndicator={false}
                  initialScrollIndex={index}
                  initialNumToRender={3}
                  windowSize={3}
                  data={photos}
                  keyExtractor={(photo) => photo.id}
                  getItemLayout={(_, itemIndex) => ({
                    length: width,
                    offset: width * itemIndex,
                    index: itemIndex,
                  })}
                  onMomentumScrollEnd={(event) => {
                    const page = Math.round(
                      event.nativeEvent.contentOffset.x / width,
                    );
                    setSelectedIndex(
                      Math.max(0, Math.min(photos.length - 1, page)),
                    );
                  }}
                  renderItem={({ item, index: itemIndex }) => (
                    <View
                      style={{ width }}
                      accessibilityElementsHidden={itemIndex !== index}
                      importantForAccessibility={
                        itemIndex === index ? 'auto' : 'no-hide-descendants'
                      }
                    >
                      <PreviewImage
                        uri={item.uri}
                        label={`${label} ${itemIndex + 1}`}
                      />
                    </View>
                  )}
                />
              ) : null}
            </View>
          ) : (
            <PreviewImage uri={current.uri} label={label} />
          )}
          {multiple ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: spacing.md,
              }}
            >
              <ViewerButton
                label="Previous photo"
                glyph="‹"
                disabled={index === 0}
                onPress={() => goTo(index - 1)}
              />
              <Text accessibilityLiveRegion="polite" style={typography.caption}>
                {index + 1} of {photos.length}
              </Text>
              <ViewerButton
                label="Next photo"
                glyph="›"
                disabled={index === photos.length - 1}
                onPress={() => goTo(index + 1)}
              />
            </View>
          ) : null}
          {renderActions?.(current)}
        </Screen>
      </SafeAreaProvider>
    </Modal>
  );
}

function PreviewImage({ uri, label }: { uri: string; label: string }) {
  return (
    <Image
      accessible
      accessibilityRole="image"
      source={{ uri }}
      accessibilityLabel={label}
      style={{ flex: 1 }}
      contentFit="contain"
      cachePolicy="none"
    />
  );
}

function ViewerButton({
  label,
  glyph,
  onPress,
  disabled = false,
}: {
  label: string;
  glyph: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { colors, typography } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        alignItems: 'center',
        justifyContent: 'center',
        width: sizes.controlSmall,
        height: sizes.controlSmall,
        borderRadius: radius.full,
        backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
        opacity: disabled ? 0.4 : 1,
      })}
    >
      <Text style={typography.title}>{glyph}</Text>
    </Pressable>
  );
}
