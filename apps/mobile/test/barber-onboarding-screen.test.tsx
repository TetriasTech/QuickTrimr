import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';

import { BarberOnboardingScreen } from '../src/features/onboarding/screens/barber-onboarding-screen';
import { queryKeys } from '../src/lib/query/query-keys';

jest.mock('../src/features/session/session-provider', () => ({
  useMobileSession: () => ({ supabase: mockSupabase }),
}));
jest.mock('../src/lib/api/read-owned-rpc', () => ({
  readOwnedRpc: (...args: unknown[]) => mockRpc(...args),
}));
jest.mock('../src/features/connect/connect-provider', () => ({
  useConnect: () => mockConnect,
}));
jest.mock('../src/features/onboarding/screens/barber-profile-screen', () => {
  const { Button } =
    jest.requireActual<typeof import('@quicktrimr/ui')>('@quicktrimr/ui');
  return {
    BarberProfileScreen: ({ setupHeader, onContinue }: StepProps) => (
      <>
        {setupHeader}
        <Button label="Save profile and continue" onPress={onContinue} />
      </>
    ),
  };
});
jest.mock('../src/features/services/barber-services-screen', () => {
  const { Button } =
    jest.requireActual<typeof import('@quicktrimr/ui')>('@quicktrimr/ui');
  return {
    BarberServicesScreen: ({ setupHeader, onContinue }: StepProps) => (
      <>
        {setupHeader}
        <Button label="Continue to identity & payouts" onPress={onContinue} />
      </>
    ),
  };
});

type StepProps = { setupHeader: React.ReactNode; onContinue: () => void };

const userId = '11111111-1111-4111-8111-111111111111';
const mockSupabase = {};
const mockRpc = jest.fn();
const mockConnect = {
  status: {
    data: {
      accountStatus: 'not_started',
      chargesEnabled: false,
      payoutsEnabled: false,
    },
    isFetching: false,
    isError: false,
  },
  busy: false,
  error: false,
  notice: '',
  checkStatus: jest.fn(),
  start: jest.fn().mockResolvedValue(undefined),
};
const empty = {
  profileReady: false,
  servicesReady: false,
  stripeReady: false,
  onboardingComplete: false,
};

async function mount() {
  const cache = new QueryClient({
    defaultOptions: { queries: { gcTime: 0 }, mutations: { gcTime: 0 } },
  });
  cache.setQueryDefaults(queryKeys.session.profile(userId), {
    gcTime: Infinity,
  });
  cache.setQueryData(queryKeys.session.profile(userId), {
    role: 'barber',
    onboardingComplete: false,
  });
  await render(
    <QueryClientProvider client={cache}>
      <BarberOnboardingScreen userId={userId} />
    </QueryClientProvider>,
  );
  return cache;
}

test('setup shows the Stripe step after profile and services and has no bypass while unverified', async () => {
  mockRpc.mockResolvedValueOnce({ data: empty, error: null });
  await mount();
  expect(
    await screen.findByLabelText('Barber setup, step 1 of 3: Profile'),
  ).toBeOnTheScreen();
  await fireEvent.press(
    screen.getByRole('button', { name: 'Save profile and continue' }),
  );
  expect(
    screen.getByLabelText('Barber setup, step 2 of 3: Services'),
  ).toBeOnTheScreen();
  await fireEvent.press(
    screen.getByRole('button', { name: 'Continue to identity & payouts' }),
  );
  expect(
    screen.getByRole('header', { name: 'Identity & payouts' }),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Finish setup' })).toBeNull();
  await fireEvent.press(
    screen.getByRole('button', { name: 'Start Stripe setup' }),
  );
  expect(mockConnect.start).toHaveBeenCalledTimes(1);
  expect(mockRpc).toHaveBeenCalledWith(
    mockSupabase,
    userId,
    'read_barber_onboarding',
    {},
    expect.any(AbortSignal),
  );
});

test('saved setup resumes at Stripe and only the server receipt unlocks the barber journey', async () => {
  const saved = {
    ...empty,
    profileReady: true,
    servicesReady: true,
    stripeReady: true,
  };
  mockConnect.status.data = {
    accountStatus: 'verified',
    chargesEnabled: true,
    payoutsEnabled: true,
  };
  mockRpc
    .mockResolvedValueOnce({ data: saved, error: null })
    .mockResolvedValueOnce({
      data: { ...saved, onboardingComplete: true },
      error: null,
    });
  const cache = await mount();
  expect(
    await screen.findByLabelText(
      'Barber setup, step 3 of 3: Identity & payouts',
    ),
  ).toBeOnTheScreen();
  expect(cache.getQueryData(queryKeys.session.profile(userId))).toEqual({
    role: 'barber',
    onboardingComplete: false,
  });
  await fireEvent.press(screen.getByRole('button', { name: 'Finish setup' }));
  await waitFor(() =>
    expect(cache.getQueryData(queryKeys.session.profile(userId))).toEqual({
      role: 'barber',
      onboardingComplete: true,
    }),
  );
  expect(mockRpc).toHaveBeenCalledWith(
    mockSupabase,
    userId,
    'finish_barber_onboarding',
    {},
    undefined,
  );
});
