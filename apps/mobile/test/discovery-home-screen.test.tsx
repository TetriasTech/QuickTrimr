import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';

import { ClientBookingUpdatesScreen } from '../src/features/client-bookings/client-booking-updates-screen';
import { DiscoveryHomeScreen } from '../src/features/discovery/discovery-home-screen';

jest.mock('expo-router/react-navigation', () => ({ useIsFocused: () => true }));
jest.mock('../src/features/session/session-provider', () => ({
  useMobileSession: () => ({ supabase: mockSupabase }),
}));
jest.mock('../src/features/discovery/discovery-api', () => ({
  discoveryApi: () => ({
    browse: mockBrowse,
    categories: () => Promise.resolve([category]),
  }),
}));
jest.mock('../src/features/addresses/client-addresses', () => ({
  useClientAddresses: () => ({ isPending: false }),
}));
jest.mock('../src/features/addresses/client-addresses-screen', () => ({
  ClientAddressesScreen: () => null,
}));
jest.mock('../src/lib/api/read-owned-rpc', () => ({
  readOwnedRpc: (...args: unknown[]) => mockReadOwnedRpc(...args),
}));

const mockSupabase = {};
const userId = '11111111-1111-4111-8111-111111111111';
const addressId = '22222222-2222-4222-8222-222222222222';
const category = {
  id: '33333333-3333-4333-8333-333333333333',
  displayName: 'Fade',
};
const mockBrowse = jest.fn().mockResolvedValue({
  address: { id: addressId, suburb: 'Parkes', state: 'ACT' },
  topRated: [],
  nearby: [],
});
const mockReadOwnedRpc = jest.fn();

function cache() {
  return new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
}

test('When keeps the service filter and the Discover bell opens notifications', async () => {
  const openNotifications = jest.fn();
  await render(
    <QueryClientProvider client={cache()}>
      <DiscoveryHomeScreen
        userId={userId}
        photoBaseUrl="http://127.0.0.1:55321"
        onSelectBarber={jest.fn()}
        onNotifications={openNotifications}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('header', { name: 'Near you' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Map search' })).toBeNull();
  await fireEvent.press(await screen.findByRole('button', { name: 'Fade' }));
  await fireEvent.press(screen.getByRole('button', { name: 'When, Any time' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Now' }));
  await waitFor(() =>
    expect(mockBrowse).toHaveBeenLastCalledWith(
      { serviceCategoryId: category.id, bookingType: 'available_now' },
      expect.any(AbortSignal),
    ),
  );
  await fireEvent.press(screen.getByRole('button', { name: 'When, Now' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Later' }));
  await waitFor(() =>
    expect(mockBrowse).toHaveBeenLastCalledWith(
      { serviceCategoryId: category.id, bookingType: 'scheduled' },
      expect.any(AbortSignal),
    ),
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Notifications' }));
  expect(openNotifications).toHaveBeenCalledTimes(1);
});

test('Booking updates group by local day and open their booking', async () => {
  const today = new Date();
  today.setHours(11, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const update = {
    id: '44444444-4444-4444-8444-444444444444',
    kind: 'booking',
    targetId: '55555555-5555-4555-8555-555555555555',
    occurredAt: today.toISOString(),
    status: 'on_the_way',
    barberName: 'Jamie',
  };
  mockReadOwnedRpc.mockResolvedValue({
    data: {
      items: [
        update,
        {
          ...update,
          id: '66666666-6666-4666-8666-666666666666',
          status: 'paid_confirmed',
        },
        {
          ...update,
          id: '77777777-7777-4777-8777-777777777777',
          occurredAt: yesterday.toISOString(),
          status: 'declined',
        },
      ],
      nextCursor: null,
    },
    error: null,
  });
  const onOpen = jest.fn();
  await render(
    <QueryClientProvider client={cache()}>
      <ClientBookingUpdatesScreen userId={userId} onOpen={onOpen} />
    </QueryClientProvider>,
  );
  await fireEvent.press(await screen.findByText('Barber on the way'));
  expect(onOpen).toHaveBeenCalledWith(update);
  expect(screen.getAllByRole('header', { name: 'Today' })).toHaveLength(1);
  expect(screen.getByRole('header', { name: 'Yesterday' })).toBeOnTheScreen();
});
