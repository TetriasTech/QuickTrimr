import {
  BrandLockup,
  Button,
  brand,
  brandAssets,
  radius,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { Image } from 'expo-image';
import { StatusBar } from 'expo-status-bar';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export function WelcomeScreen({
  onSignIn,
  onCreateAccount,
}: {
  onSignIn: () => void;
  onCreateAccount: () => void;
}) {
  const { colors, typography } = useTheme();
  const p = brand.palette;
  const dark = colors.background === p.night;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <ScrollView
        contentContainerStyle={{
          padding: spacing.lg,
          gap: spacing.lg,
          flexGrow: 1,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <BrandLockup inverse={dark} />
        <View style={{ gap: spacing.compact }}>
          <Text accessibilityRole="header" style={typography.hero}>
            Find your{'\n'}
            <Text style={{ color: colors.accent }}>fresh cut.</Text>
          </Text>
          <Text style={typography.subhead}>
            Book a barber who comes to you.
          </Text>
        </View>
        <View
          style={{
            aspectRatio: 1.25,
            borderRadius: radius.lg,
            overflow: 'hidden',
          }}
        >
          <Image
            source={brandAssets.editorial}
            contentFit="cover"
            contentPosition="center"
            accessibilityLabel="Editorial image of a barber crafting a haircut at home"
            style={{ width: '100%', height: '100%' }}
          />
        </View>
        <View style={{ gap: spacing.compact, marginTop: 'auto' }}>
          <Button
            label="Create an account"
            accessibilityLabel="Create an account"
            variant="highlight"
            size="large"
            onPress={onCreateAccount}
          />
          <Button
            label="Sign in"
            accessibilityLabel="Sign in"
            variant={dark ? 'inverse' : 'secondary'}
            onPress={onSignIn}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
