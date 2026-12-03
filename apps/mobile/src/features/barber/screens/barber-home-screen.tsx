import {
  BrandLockup,
  Button,
  Card,
  Screen,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { router } from 'expo-router';
import { Text, View } from 'react-native';

export function BarberHomeScreen() {
  const { colors, typography } = useTheme();
  return (
    <Screen scroll contentContainerStyle={{ gap: spacing.xl }}>
      <BrandLockup />
      <View style={{ gap: spacing.sm }}>
        <Text accessibilityRole="header" style={typography.display}>
          Your workday<Text style={{ color: colors.accent }}>.</Text>
        </Text>
        <Text style={typography.subhead}>
          Your availability, services and payment setup, all in one place.
        </Text>
      </View>
      <Card style={{ gap: spacing.md, padding: spacing.lg }}>
        <Text style={typography.title}>Available Now</Text>
        <Text style={typography.body}>
          Set your Available Now session when you’re ready to take requests.
        </Text>
        <Button
          label="Manage availability"
          size="large"
          onPress={() => router.push('/available-now')}
        />
      </Card>
      <Card style={{ gap: spacing.md, padding: spacing.lg }}>
        <Text style={typography.title}>Your services</Text>
        <Text style={typography.subhead}>
          Update your prices and show examples of your work.
        </Text>
        <Button
          label="Services, prices & photos"
          variant="secondary"
          onPress={() => router.push('/barber-services')}
        />
      </Card>
      <Card style={{ gap: spacing.md, padding: spacing.lg }}>
        <Text style={typography.title}>Earnings</Text>
        <Button
          label="Earnings & balance"
          variant="secondary"
          onPress={() => router.push('/(barber)/earnings')}
        />
      </Card>
    </Screen>
  );
}
