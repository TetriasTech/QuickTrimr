import { developmentPrivacyNoticeVersion } from '@quicktrimr/shared';
import { spacing, useTheme } from '@quicktrimr/ui';
import { Text, View } from 'react-native';

const sections = [
  [
    'What QuickTrimr collects',
    'Account details include your email and profile information, such as a name, phone number or optional photo. Customers give us a service address and any entry instructions they choose to add. Barbers provide a service area and may give us their working location when using Available Now.',
  ],
  [
    'Why we use it',
    'We use your information to manage accounts, match customers and barbers, arrange bookings, process payments and payouts, and help resolve issues. Stripe collects card details and handles barber identity and bank details in its own forms.',
  ],
  [
    'Who can see it',
    'Barbers see a customer’s exact service address and contact details during an accepted, active booking. Customers see a barber’s public profile and approximate service area. Visible reviews show a customer’s name and profile photo only when that customer chooses to share them.',
  ],
  [
    'Your choices',
    'You can search for an address yourself or choose to use device location. You can skip an optional photo and keep your review identity private. An account, contact details and a service address are needed to book. Barbers need Stripe verification to receive paid requests.',
  ],
  [
    'Questions or changes',
    'For this development preview, ask the person who provided your test account to help you access or correct its details or to raise a privacy concern. Use synthetic names and addresses in this preview.',
  ],
] as const;

export function PrivacyNoticeContents() {
  const { typography } = useTheme();
  return (
    <View style={{ gap: spacing.md }}>
      <Text style={typography.caption}>
        Development preview · {developmentPrivacyNoticeVersion}
      </Text>
      {sections.map(([heading, text]) => (
        <View key={heading} style={{ gap: spacing.xs }}>
          <Text accessibilityRole="header" style={typography.headline}>
            {heading}
          </Text>
          <Text style={typography.body}>{text}</Text>
        </View>
      ))}
    </View>
  );
}
