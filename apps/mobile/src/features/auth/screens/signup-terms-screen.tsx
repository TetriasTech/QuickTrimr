import { developmentSignupTermsVersion } from '@quicktrimr/shared';
import {
  BrandLockup,
  Button,
  Screen,
  radius,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { signupTermsReceiptSchema } from '@quicktrimr/validation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useMobileSession } from '@/features/session/session-provider';
import { readOwnedRpc } from '@/lib/api/read-owned-rpc';
import { queryKeys } from '@/lib/query/query-keys';

import { developmentRegistrationEnabled } from '../development-registration';

import { SignOutButton } from './sign-out-button';

const previewTerms = [
  [
    'Using the preview',
    'QuickTrimr connects customers with mobile barbers. This development preview uses fictional accounts, bookings and payments. Use only test details and images you’re allowed to share.',
  ],
  [
    'Your account',
    'Keep your sign-in details private. Use your own test account and treat other testers respectfully.',
  ],
  [
    'Help with the preview',
    'If you spot a problem or want help with your test account, contact the person who invited you.',
  ],
] as const;

export function SignupTermsScreen({
  userId,
  version,
}: {
  userId: string;
  version: string;
}) {
  const { colors, typography } = useTheme();
  const { supabase } = useMobileSession();
  const cache = useQueryClient();
  const [accepted, setAccepted] = useState(false);
  const [requiredError, setRequiredError] = useState(false);
  const saving = useRef(false);
  const canAccept =
    developmentRegistrationEnabled() &&
    version === developmentSignupTermsVersion;
  const submit = useMutation({
    async mutationFn() {
      const result = await readOwnedRpc(
        supabase,
        userId,
        'accept_signup_terms',
        {
          p_version: version,
          p_accepted: true,
        },
      );
      if (result.error) throw result.error;
      const receipt = signupTermsReceiptSchema.parse(result.data);
      if (receipt.version !== version)
        throw new Error('Unexpected terms version.');
      return receipt;
    },
    onSuccess() {
      return cache.invalidateQueries({
        queryKey: queryKeys.session.profile(userId),
        exact: true,
      });
    },
    onSettled() {
      saving.current = false;
    },
  });

  function continueSignup() {
    if (saving.current || !canAccept) return;
    if (!accepted) {
      setRequiredError(true);
      return;
    }
    saving.current = true;
    submit.mutate();
  }

  return (
    <Screen
      scroll
      contentContainerStyle={{
        gap: spacing.lg,
        paddingHorizontal: spacing.inset,
      }}
    >
      <BrandLockup />
      <View style={{ gap: spacing.xs }}>
        <Text accessibilityRole="header" style={typography.title}>
          Terms &amp; Conditions
        </Text>
        {canAccept ? (
          <Text style={typography.caption}>
            Development preview · {version}
          </Text>
        ) : null}
      </View>
      {canAccept ? (
        <>
          {previewTerms.map(([heading, body]) => (
            <View key={heading} style={{ gap: spacing.xs }}>
              <Text accessibilityRole="header" style={typography.headline}>
                {heading}
              </Text>
              <Text style={typography.body}>{body}</Text>
            </View>
          ))}
          <View style={{ gap: spacing.sm }}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel="I agree to the Terms & Conditions"
              accessibilityState={{
                checked: accepted,
                disabled: submit.isPending,
              }}
              disabled={submit.isPending}
              onPress={() => {
                setAccepted(!accepted);
                setRequiredError(false);
                submit.reset();
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.sm,
                paddingVertical: spacing.sm,
              }}
            >
              <View
                style={{
                  width: 24,
                  height: 24,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: 1,
                  borderRadius: radius.sm / 2,
                  borderColor: requiredError
                    ? colors.danger
                    : accepted
                      ? colors.accent
                      : colors.inputBorder,
                  backgroundColor: accepted ? colors.accent : colors.surface,
                }}
              >
                {accepted ? (
                  <Text
                    style={[typography.caption, { color: colors.onAccent }]}
                  >
                    ✓
                  </Text>
                ) : null}
              </View>
              <Text style={[typography.body, { flex: 1 }]}>
                I agree to the Terms &amp; Conditions
              </Text>
            </Pressable>
            {requiredError || submit.isError ? (
              <Text
                accessibilityRole="alert"
                style={[typography.caption, { color: colors.danger }]}
              >
                {requiredError
                  ? 'Tick the box to accept the Terms & Conditions before continuing.'
                  : 'Could not save your acceptance. Please try again.'}
              </Text>
            ) : null}
            <Button
              label="Continue"
              loading={submit.isPending}
              onPress={continueSignup}
            />
          </View>
        </>
      ) : (
        <Text accessibilityRole="alert" style={typography.body}>
          The current terms are unavailable in this version of QuickTrimr.
        </Text>
      )}
      <SignOutButton />
    </Screen>
  );
}
