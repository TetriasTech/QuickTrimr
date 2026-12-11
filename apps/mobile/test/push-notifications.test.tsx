import { BOOKING_REQUEST_RECEIVED_SIGNAL } from '@quicktrimr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, Button } from 'react-native';

import { SignOutButton } from '../src/features/auth/screens/sign-out-button';
import { PushPermissionAction } from '../src/features/push-notifications/push-permission-action';
import {
  PushNotificationProvider,
  useBookingRequestPush,
} from '../src/features/push-notifications/push-provider';

import type { DevicePushToken } from 'expo-notifications';
import type { PropsWithChildren } from 'react';

const mockPermission = jest.fn();
const mockRequestPermission = jest.fn();
const mockExpoToken = jest.fn();
const mockRegisterListener = jest.fn();
const mockNotificationListener = jest.fn();
const mockSignOut = jest.fn();
const mockRpc = jest.fn();
const mockSetHeader = jest.fn();
const mockReadConsent = jest.fn();
const mockSaveConsent = jest.fn();
const installationId = 'a3333333-3333-4333-8333-333333333333';
const fixtureUser = 'a4444444-4444-4444-8444-444444444444';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { easConfig: { projectId: 'synthetic-project' } },
  ExecutionEnvironment: { StoreClient: 'storeClient' },
}));

jest.mock('../src/features/push-notifications/push-native', () => ({
  loadPushNotifications: async () => ({
    getPermissionsAsync: mockPermission,
    requestPermissionsAsync: mockRequestPermission,
    getExpoPushTokenAsync: mockExpoToken,
    addPushTokenListener: mockRegisterListener,
    addNotificationReceivedListener: mockNotificationListener,
  }),
}));

jest.mock('../src/features/push-notifications/push-installation', () => ({
  ensurePushInstallation: () => Promise.resolve(installationId),
  readPushInstallation: () => Promise.resolve(installationId),
  readPushConsent: () => mockReadConsent(),
  savePushConsent: (userId: string) => mockSaveConsent(userId),
}));

jest.mock('../src/features/session/session-provider', () => ({
  useMobileSession: () => mockSession,
}));

const mockSession = {
  userId: fixtureUser,
  state: { status: 'signed-in', onboardingComplete: true },
  supabase: {
    auth: {
      getSession: async () => ({
        data: {
          session: {
            user: { id: fixtureUser },
            access_token: 'synthetic-session',
          },
        },
      }),
      signOut: mockSignOut,
    },
    rpc: mockRpc,
  },
};

function wrap() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false, gcTime: 0 } },
  });
  return function TestProviders({ children }: PropsWithChildren) {
    return (
      <QueryClientProvider client={client}>
        <PushNotificationProvider>{children}</PushNotificationProvider>
      </QueryClientProvider>
    );
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() });
  mockReadConsent.mockResolvedValue(null);
  mockPermission.mockResolvedValue({ granted: false, canAskAgain: true });
  mockRequestPermission.mockResolvedValue({ granted: true });
  mockExpoToken.mockResolvedValue({ data: 'ExpoPushToken[synthetic-first]' });
  mockRegisterListener.mockReturnValue({ remove: jest.fn() });
  mockSignOut.mockResolvedValue({ error: null });
  mockSaveConsent.mockImplementation(async () => {
    mockReadConsent.mockResolvedValue(fixtureUser);
  });
  mockSetHeader.mockImplementation(() =>
    Object.assign(Promise.resolve({ error: null }), {
      abortSignal: () => Promise.resolve({ error: null }),
    }),
  );
  mockRpc.mockReturnValue({ setHeader: mockSetHeader });
});

afterEach(() => jest.restoreAllMocks());

test('requires an explicit in-context tap, binds the Expo token and replaces it after rotation', async () => {
  await render(<PushPermissionAction audience="barber" />, { wrapper: wrap() });
  const enable = await screen.findByRole('button', {
    name: 'Enable notifications',
  });
  expect(mockRequestPermission).not.toHaveBeenCalled();
  expect(mockRpc).not.toHaveBeenCalled();
  await fireEvent.press(enable);
  await waitFor(() =>
    expect(mockRpc).toHaveBeenCalledWith('register_my_push_device', {
      p_installation_id: installationId,
      p_expo_push_token: 'ExpoPushToken[synthetic-first]',
    }),
  );
  expect(mockRequestPermission).toHaveBeenCalledTimes(1);
  expect(mockSetHeader).toHaveBeenCalledWith(
    'Authorization',
    'Bearer synthetic-session',
  );
  mockPermission.mockResolvedValue({ granted: true });
  mockExpoToken.mockResolvedValue({ data: 'ExpoPushToken[synthetic-next]' });
  const nativeToken: DevicePushToken = {
    type: 'ios',
    data: 'synthetic-native-next',
  };
  await act(async () => {
    mockRegisterListener.mock.calls[0]![0](nativeToken);
  });
  await waitFor(() =>
    expect(mockRpc).toHaveBeenCalledWith('register_my_push_device', {
      p_installation_id: installationId,
      p_expo_push_token: 'ExpoPushToken[synthetic-next]',
    }),
  );
  expect(mockExpoToken).toHaveBeenLastCalledWith({
    projectId: 'synthetic-project',
    devicePushToken: nativeToken,
  });
  expect(mockRequestPermission).toHaveBeenCalledTimes(1);
});

test('handles denied notifications without disabling the adjacent booking action', async () => {
  const continueBooking = jest.fn();
  mockRequestPermission.mockResolvedValue({ granted: false });
  await render(
    <>
      <PushPermissionAction audience="customer" />
      <Button title="Continue to payment" onPress={continueBooking} />
    </>,
    { wrapper: wrap() },
  );
  await fireEvent.press(
    await screen.findByRole('button', { name: 'Enable notifications' }),
  );
  expect(
    await screen.findByText(/You may miss booking responses/),
  ).toBeOnTheScreen();
  expect(mockExpoToken).not.toHaveBeenCalled();
  expect(mockRpc).not.toHaveBeenCalled();
  await fireEvent.press(
    screen.getByRole('button', { name: 'Continue to payment' }),
  );
  expect(continueBooking).toHaveBeenCalledTimes(1);
});

test('refreshes the focused inbox for a request push and removes the listener on blur', async () => {
  const refresh = jest.fn();
  const remove = jest.fn();
  mockNotificationListener.mockReturnValue({ remove });
  mockReadConsent.mockResolvedValue(fixtureUser);
  mockPermission.mockResolvedValue({ granted: true });
  function Inbox({ focused }: { focused: boolean }) {
    useBookingRequestPush(focused, refresh);
    return null;
  }
  const component = await render(<Inbox focused />, { wrapper: wrap() });
  await waitFor(() =>
    expect(mockNotificationListener).toHaveBeenCalledTimes(1),
  );
  const received = mockNotificationListener.mock.calls[0]![0];
  received({ request: { content: { data: {} } } });
  expect(refresh).not.toHaveBeenCalled();
  received({
    request: { content: { data: { event: BOOKING_REQUEST_RECEIVED_SIGNAL } } },
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  await component.rerender(<Inbox focused={false} />);
  expect(remove).toHaveBeenCalledTimes(1);
});

test('keeps the current session on revocation error and retries before signing out', async () => {
  mockSetHeader.mockResolvedValueOnce({
    error: new Error('Network unavailable'),
  });
  await render(<SignOutButton />, { wrapper: wrap() });
  await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
  const retry = await screen.findByRole('button', {
    name: 'Try sign-out again',
  });
  expect(mockSignOut).not.toHaveBeenCalled();
  expect(mockRpc).toHaveBeenCalledWith('revoke_my_push_device', {
    p_installation_id: installationId,
  });
  await fireEvent.press(retry);
  await waitFor(() =>
    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' }),
  );
  expect(mockRpc).toHaveBeenCalledTimes(2);
  expect(mockRpc.mock.invocationCallOrder[1]).toBeLessThan(
    mockSignOut.mock.invocationCallOrder[0]!,
  );
});
