import { Avatar, Button, radius, spacing, useTheme } from '@quicktrimr/ui';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text } from 'react-native';

import { PhotoPreview } from './photo-preview';

export function ProfilePhotoControl({
  uri,
  initials,
  onChoose,
  onDiscard,
  busy = false,
  choosing = false,
}: {
  uri: string | null | undefined;
  initials: string;
  onChoose: () => void;
  onDiscard?: () => void;
  busy?: boolean;
  choosing?: boolean;
}) {
  const { colors, typography } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          uri ? 'View or change profile photo' : 'Add profile photo'
        }
        accessibilityState={{ busy: choosing, disabled: busy }}
        disabled={busy}
        onPress={uri ? () => setOpen(true) : onChoose}
        style={({ pressed }) => ({
          alignSelf: 'center',
          marginBottom: spacing.sm,
          opacity: pressed ? 0.72 : 1,
        })}
      >
        <Avatar
          size="large"
          initials={initials}
          accessibilityLabel="Profile photo"
          {...(uri ? { source: { uri } } : {})}
        />
        {choosing ? (
          <ActivityIndicator
            color={colors.accent}
            style={{ position: 'absolute', bottom: 0, right: 0 }}
          />
        ) : (
          <Text
            importantForAccessibility="no"
            style={[
              typography.subhead,
              {
                position: 'absolute',
                bottom: 0,
                right: 0,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: radius.full,
                backgroundColor: colors.surface,
                paddingHorizontal: spacing.sm,
                color: colors.accent,
              },
            ]}
          >
            {uri ? '✎' : '+'}
          </Text>
        )}
      </Pressable>
      {open && uri ? (
        <PhotoPreview
          photos={[{ id: 'profile', uri }]}
          label="Profile photo"
          onClose={() => setOpen(false)}
          renderActions={() => (
            <>
              <Button
                label="Change profile photo"
                loading={choosing}
                disabled={busy}
                onPress={onChoose}
              />
              {onDiscard ? (
                <Button
                  label="Undo photo change"
                  size="small"
                  variant="ghost"
                  disabled={busy}
                  onPress={() => {
                    onDiscard();
                    setOpen(false);
                  }}
                />
              ) : null}
            </>
          )}
        />
      ) : null}
    </>
  );
}
