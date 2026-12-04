import { fireEvent, render, screen } from '@testing-library/react-native';

import { AuthScreen } from '../src/features/auth/screens/auth-screen';

const mockSignUp = jest.fn();
const mockResend = jest.fn();
const mockVerifyOtp = jest.fn();

jest.mock('../src/features/session/session-provider', () => ({
  useMobileSession: () => ({
    supabase: {
      auth: {
        signUp: mockSignUp,
        resend: mockResend,
        verifyOtp: mockVerifyOtp,
      },
    },
  }),
}));
jest.mock('../src/lib/api/supabase', () => ({
  createRecoverySupabase: jest.fn(),
}));
jest.mock('../src/lib/env', () => ({
  mobileEnv: { supabaseUrl: 'http://127.0.0.1:55321' },
}));
jest.mock('../src/brand/welcome-screen', () => {
  const { Button } =
    jest.requireActual<typeof import('@quicktrimr/ui')>('@quicktrimr/ui');
  return {
    WelcomeScreen: ({ onCreateAccount }: { onCreateAccount: () => void }) => (
      <Button label="Create an account" onPress={onCreateAccount} />
    ),
  };
});

beforeEach(() => {
  jest.clearAllMocks();
  mockSignUp.mockResolvedValue({ data: { session: null }, error: null });
  mockVerifyOtp.mockResolvedValue({ error: null });
});

test.each(['client', 'barber'])(
  'selects %s before registration and verifies the code for the submitted email',
  async (role) => {
    await render(<AuthScreen />);
    await fireEvent.press(
      screen.getByRole('button', { name: 'Create an account' }),
    );
    expect(
      screen.getByRole('header', { name: 'Choose your account type' }),
    ).toBeOnTheScreen();
    expect(screen.queryByLabelText('Email')).toBeNull();
    await fireEvent.press(
      screen.getByRole('button', {
        name: role === 'client' ? 'Customer' : 'Barber',
      }),
    );
    expect(
      screen.getByRole('button', { name: 'Read the privacy notice' }),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Email')).toBeOnTheScreen();
    const email = 'mobile-auth-fixture@example.invalid';
    await fireEvent.changeText(screen.getByLabelText('Email'), email);
    await fireEvent.changeText(
      screen.getByLabelText('Password'),
      'FixturePass123!',
    );
    await fireEvent.press(
      screen.getByRole('button', { name: 'Create account' }),
    );
    expect(mockSignUp).toHaveBeenCalledWith({
      email,
      password: 'FixturePass123!',
      options: {
        data: {
          signup_role: role,
        },
      },
    });
    expect(await screen.findByText(new RegExp(email))).toBeOnTheScreen();
    expect(screen.queryByLabelText('Email')).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Email code'), '101010');
    await fireEvent.press(
      screen.getByRole('button', { name: 'Confirm email' }),
    );
    expect(mockVerifyOtp).toHaveBeenCalledWith({
      email,
      token: '101010',
      type: 'signup',
    });
  },
);

test('reports failures instead of claiming that confirmation email was sent', async () => {
  mockResend.mockResolvedValueOnce({
    error: { status: 500, code: 'unexpected_failure' },
  });
  await render(<AuthScreen />);
  await fireEvent.press(
    screen.getByRole('button', { name: 'Create an account' }),
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Customer' }));
  await fireEvent.changeText(
    screen.getByLabelText('Email'),
    'mobile-auth-fixture@example.invalid',
  );
  await fireEvent.changeText(
    screen.getByLabelText('Password'),
    'FixturePass123!',
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
  const resend = await screen.findByRole('button', {
    name: 'Send a new confirmation code',
  });
  await fireEvent.press(resend);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /We could not complete the request/,
  );
  expect(screen.queryByText(/a new code will be sent/)).toBeNull();
});
