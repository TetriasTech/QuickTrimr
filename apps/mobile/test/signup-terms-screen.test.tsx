import { developmentSignupTermsVersion } from '@quicktrimr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';

import { SignupTermsScreen } from '../src/features/auth/screens/signup-terms-screen';
import { queryKeys } from '../src/lib/query/query-keys';

const mockWrite = jest.fn();
jest.mock('../src/features/session/session-provider', () => ({
  useMobileSession: () => ({ supabase: {} }),
}));
jest.mock('../src/lib/api/read-owned-rpc', () => ({
  readOwnedRpc: (...args: unknown[]) => mockWrite(...args),
}));
jest.mock('../src/lib/env', () => ({
  mobileEnv: { supabaseUrl: 'http://127.0.0.1:55321' },
}));

test('requires an explicit tick and preserves the gate after a failed save', async () => {
  const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const version = developmentSignupTermsVersion;
  const cache = new QueryClient({
    defaultOptions: { mutations: { gcTime: 0 } },
  });
  const refresh = jest.spyOn(cache, 'invalidateQueries');
  mockWrite
    .mockResolvedValueOnce({ error: new Error('offline') })
    .mockResolvedValueOnce({
      data: { version, acceptedAt: '2026-12-04T07:00:00Z' },
    });
  await render(
    <QueryClientProvider client={cache}>
      <SignupTermsScreen userId={userId} version={version} />
    </QueryClientProvider>,
  );
  const continueButton = () => screen.getByRole('button', { name: 'Continue' });
  const checkbox = screen.getByRole('checkbox', {
    name: 'I agree to the Terms & Conditions',
  });
  expect(checkbox).not.toBeChecked();
  await fireEvent.press(continueButton());
  expect(screen.getByRole('alert')).toHaveTextContent(/Tick the box/);
  expect(mockWrite).not.toHaveBeenCalled();

  await fireEvent.press(checkbox);
  await fireEvent.press(continueButton());
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not save/);
  expect(refresh).not.toHaveBeenCalled();

  await fireEvent.press(continueButton());
  await waitFor(() =>
    expect(refresh).toHaveBeenCalledWith({
      queryKey: queryKeys.session.profile(userId),
      exact: true,
    }),
  );
  expect(mockWrite).toHaveBeenLastCalledWith(
    {},
    userId,
    'accept_signup_terms',
    {
      p_version: version,
      p_accepted: true,
    },
  );
});
