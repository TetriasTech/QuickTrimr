import { USER_ROLE_VALUE } from '@quicktrimr/shared';
import {
  BrandLockup,
  Button,
  Screen,
  TextInput,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import {
  authCodeSchema,
  authEmailSchema,
  authPasswordSchema,
  type CreateOrSyncProfileRequest,
} from '@quicktrimr/validation';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { WelcomeScreen } from '@/brand/welcome-screen';
import { authFailure, authMessages } from '@/features/auth/auth-errors';
import { PrivacyNoticeContents } from '@/features/auth/privacy/privacy-notice';
import { useMobileSession } from '@/features/session/session-provider';
import { createRecoverySupabase } from '@/lib/api/supabase';

import { developmentRegistrationEnabled } from '../development-registration';

import { AccountRoleScreen } from './account-role-screen';

import type { SupabaseClient } from '@supabase/supabase-js';

type Mode =
  | 'sign-in'
  | 'choose-role'
  | 'privacy-notice'
  | 'sign-up'
  | 'confirm-email'
  | 'forgot-password'
  | 'verify-reset'
  | 'new-password';

type FormMode = Exclude<Mode, 'choose-role' | 'privacy-notice'>;

const titles: Record<FormMode, string> = {
  'sign-in': 'Sign in',
  'sign-up': 'Create an account',
  'confirm-email': 'Confirm your email',
  'forgot-password': 'Reset your password',
  'verify-reset': 'Verify your reset code',
  'new-password': 'Choose a new password',
};

const actions: Record<FormMode, string> = {
  'sign-in': 'Sign in',
  'sign-up': 'Create account',
  'confirm-email': 'Confirm email',
  'forgot-password': 'Send reset code',
  'verify-reset': 'Verify code',
  'new-password': 'Save password',
};

export function AuthScreen() {
  const { colors, typography } = useTheme();
  const { supabase } = useMobileSession();
  const [entered, setEntered] = useState(false);
  const [mode, setMode] = useState<Mode>('sign-in');
  const [roleSelectionFrom, setRoleSelectionFrom] = useState<
    'welcome' | 'sign-in'
  >('welcome');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const previewSignup = developmentRegistrationEnabled();
  const [role, setRole] = useState<CreateOrSyncProfileRequest['role']>();
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const submitting = useRef(false);
  const recovery = useRef<SupabaseClient | null>(null);

  const showPassword = ['sign-in', 'sign-up', 'new-password'].includes(mode);
  const showCode = mode === 'confirm-email' || mode === 'verify-reset';

  function transition(next: Mode, message = '') {
    setMode(next);
    setPassword('');
    setCode('');
    setError('');
    setStatus(message);
    setNeedsConfirmation(false);
    if (next !== 'new-password') recovery.current = null;
  }

  function chooseRoleFrom(source: 'welcome' | 'sign-in') {
    setRoleSelectionFrom(source);
    setRole(undefined);
    transition('choose-role');
    setEntered(true);
  }

  async function submit() {
    if (
      submitting.current ||
      mode === 'choose-role' ||
      mode === 'privacy-notice'
    )
      return;
    setError('');
    setStatus('');
    const validatedEmail = authEmailSchema.safeParse(email);
    if (mode !== 'new-password' && !validatedEmail.success) {
      setError('Enter a valid email address.');
      return;
    }
    if (showPassword && !authPasswordSchema.safeParse(password).success) {
      setError('Enter a password.');
      return;
    }
    const validatedCode = authCodeSchema.safeParse(code);
    if (showCode && !validatedCode.success) {
      setError('Enter the code from your email.');
      return;
    }
    if (mode === 'sign-up') {
      if (!previewSignup) return;
      if (!role) {
        setError('Choose Customer or Barber.');
        return;
      }
    }
    submitting.current = true;
    setBusy(true);
    try {
      const address = validatedEmail.data ?? '';
      const token = validatedCode.data ?? '';
      switch (mode) {
        case 'sign-in': {
          const { error: failure } = await supabase.auth.signInWithPassword({
            email: address,
            password,
          });
          if (failure) {
            const reason = authFailure(failure);
            setEmail(address);
            setNeedsConfirmation(reason === 'email_not_confirmed');
            setError(authMessages[reason]);
          }
          break;
        }
        case 'sign-up': {
          const result = await supabase.auth.signUp({
            email: address,
            password,
            options: {
              data: {
                signup_role: role,
              },
            },
          });
          if (result.error) setError(authMessages[authFailure(result.error)]);
          else if (!result.data.session) {
            setEmail(address);
            transition('confirm-email');
          }
          break;
        }
        case 'confirm-email': {
          const result = await supabase.auth.verifyOtp({
            email: address,
            token,
            type: 'signup',
          });
          if (result.error) setError(authMessages[authFailure(result.error)]);
          break;
        }
        case 'forgot-password': {
          const { error: failure } =
            await supabase.auth.resetPasswordForEmail(address);
          if (failure && failure.code !== 'user_not_found')
            setError(authMessages[authFailure(failure)]);
          else
            transition(
              'verify-reset',
              'If there is an account for this email, you’ll receive a reset code.',
            );
          break;
        }
        case 'verify-reset': {
          const client = createRecoverySupabase();
          const result = await client.auth.verifyOtp({
            email: address,
            token,
            type: 'recovery',
          });
          if (result.error || !result.data.session)
            setError(
              result.error
                ? authMessages[authFailure(result.error)]
                : authMessages.unavailable,
            );
          else {
            recovery.current = client;
            transition('new-password');
          }
          break;
        }
        case 'new-password': {
          const client = recovery.current;
          if (!client) {
            transition('forgot-password');
            break;
          }
          const result = await client.auth.updateUser({ password });
          if (result.error) setError(authMessages[authFailure(result.error)]);
          else {
            await client.auth.signOut({ scope: 'local' });
            transition(
              'sign-in',
              'Password updated. Sign in with your new password.',
            );
          }
          break;
        }
      }
    } catch {
      setError(authMessages.unavailable);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function resendConfirmation() {
    if (submitting.current) return;
    const address = authEmailSchema.safeParse(email);
    if (!address.success) {
      setError('Enter a valid email address.');
      return;
    }
    submitting.current = true;
    setBusy(true);
    setStatus('');
    setError('');
    try {
      const result = await supabase.auth.resend({
        type: 'signup',
        email: address.data,
      });
      if (result.error && result.error.code !== 'user_not_found')
        setError(authMessages[authFailure(result.error)]);
      else setStatus('If confirmation is required, a new code will be sent.');
    } catch {
      setError(authMessages.unavailable);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (!entered)
    return (
      <WelcomeScreen
        onSignIn={() => {
          transition('sign-in');
          setEntered(true);
        }}
        onCreateAccount={() => chooseRoleFrom('welcome')}
      />
    );

  if (mode === 'choose-role')
    return (
      <AccountRoleScreen
        backLabel={
          roleSelectionFrom === 'welcome'
            ? 'Back to welcome'
            : 'Back to sign in'
        }
        onBack={() => {
          if (roleSelectionFrom === 'welcome') setEntered(false);
          else transition('sign-in');
        }}
        onChoose={(selection) => {
          setRole(selection);
          transition('sign-up');
        }}
      />
    );

  if (mode === 'privacy-notice')
    return (
      <Screen scroll contentContainerStyle={{ gap: spacing.md }}>
        <Button
          label="Back to registration"
          size="small"
          variant="ghost"
          style={{ alignSelf: 'flex-start' }}
          onPress={() => transition('sign-up')}
        />
        <Text accessibilityRole="header" style={typography.title}>
          Privacy notice
        </Text>
        <PrivacyNoticeContents />
      </Screen>
    );

  const confirming = mode === 'confirm-email';
  return (
    <Screen
      scroll
      contentContainerStyle={{ gap: spacing.lg, padding: spacing.lg }}
    >
      <Button
        label="← Back"
        accessibilityLabel={
          mode === 'sign-up' ? 'Back to account type' : 'Back to welcome'
        }
        variant="ghost"
        style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }}
        disabled={busy}
        onPress={() => {
          if (mode === 'sign-up') chooseRoleFrom(roleSelectionFrom);
          else setEntered(false);
        }}
      />
      <View style={{ gap: spacing.xs }}>
        <BrandLockup />
        <Text style={typography.eyebrow}>YOUR NEXT GREAT CUT STARTS HERE</Text>
        <Text accessibilityRole="header" style={typography.display}>
          {mode === 'sign-up'
            ? `Create your ${role === USER_ROLE_VALUE.BARBER ? 'barber' : 'customer'} account`
            : titles[mode]}
        </Text>
      </View>
      {mode === 'sign-up' && !previewSignup ? (
        <Text style={typography.body}>
          Registration will open when the Terms &amp; Conditions and privacy
          policy are published. You can sign in with an existing account.
        </Text>
      ) : null}
      {mode === 'sign-up' && previewSignup ? (
        <View style={{ gap: spacing.xs }}>
          <Text style={typography.caption}>
            We use your email to set up and secure your account.
          </Text>
          <Button
            label="Read the privacy notice"
            variant="ghost"
            size="small"
            style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }}
            disabled={busy}
            onPress={() => transition('privacy-notice')}
          />
        </View>
      ) : null}
      {confirming && (
        <Text style={typography.body}>
          Enter the confirmation code for {email}.
          {previewSignup
            ? ' Check the local development inbox for the code.'
            : ' Check your inbox and spam folder.'}
        </Text>
      )}
      {mode !== 'new-password' &&
        !confirming &&
        (mode !== 'sign-up' || previewSignup) && (
          <TextInput
            label="Email"
            value={email}
            onChangeText={setEmail}
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            editable={!busy}
          />
        )}
      {showPassword && (mode !== 'sign-up' || previewSignup) && (
        <TextInput
          label={mode === 'new-password' ? 'New password' : 'Password'}
          value={password}
          onChangeText={setPassword}
          autoComplete={
            mode === 'sign-in' ? 'current-password' : 'new-password'
          }
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          editable={!busy}
        />
      )}
      {showCode && (
        <TextInput
          label="Email code"
          value={code}
          onChangeText={setCode}
          autoComplete="one-time-code"
          keyboardType="number-pad"
          editable={!busy}
        />
      )}
      {error ? (
        <Text
          accessibilityRole="alert"
          style={{ ...typography.body, color: colors.danger }}
        >
          {error}
        </Text>
      ) : null}
      {status ? (
        <Text accessibilityLiveRegion="polite" style={typography.body}>
          {status}
        </Text>
      ) : null}
      {mode !== 'sign-up' || previewSignup ? (
        <Button
          label={actions[mode]}
          loading={busy}
          onPress={() =>
            submit().catch(() => setError(authMessages.unavailable))
          }
        />
      ) : null}
      {mode === 'confirm-email' && (
        <Button
          label="Send a new confirmation code"
          variant="secondary"
          disabled={busy}
          onPress={() =>
            resendConfirmation().catch(() => setError(authMessages.unavailable))
          }
        />
      )}
      {mode === 'sign-in' ? (
        <>
          {needsConfirmation && (
            <Button
              label="Confirm email"
              variant="secondary"
              disabled={busy}
              onPress={() => transition('confirm-email')}
            />
          )}
          <Button
            label="Forgot password?"
            variant="ghost"
            disabled={busy}
            onPress={() => transition('forgot-password')}
          />
          <Button
            label="Create an account"
            variant="secondary"
            disabled={busy}
            onPress={() => chooseRoleFrom('sign-in')}
          />
        </>
      ) : (
        <Button
          label="Back to sign in"
          variant="ghost"
          disabled={busy}
          onPress={() => transition('sign-in')}
        />
      )}
      {mode === 'verify-reset' && (
        <Button
          label="Request a new reset code"
          variant="secondary"
          disabled={busy}
          onPress={() => transition('forgot-password')}
        />
      )}
    </Screen>
  );
}
