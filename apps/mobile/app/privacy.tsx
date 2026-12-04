import { Screen, spacing } from '@quicktrimr/ui';

import { PrivacyNoticeContents } from '@/features/auth/privacy/privacy-notice';

export default function PrivacyRoute() {
  return (
    <Screen
      scroll
      edges={['left', 'right', 'bottom']}
      contentContainerStyle={{ paddingHorizontal: spacing.inset }}
    >
      <PrivacyNoticeContents />
    </Screen>
  );
}
