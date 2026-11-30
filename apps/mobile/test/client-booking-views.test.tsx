import { BOOKING_STATUS } from '@quicktrimr/shared';
import { getBookingStatusPresentation } from '@quicktrimr/ui/presentation';
import {
  clientBookingDetailSchema,
  clientBookingPageSchema,
} from '@quicktrimr/validation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';

import { clientBookingNextStep } from '../src/features/client-bookings/booking-presentation';
import { ClientBookingDetailScreen } from '../src/features/client-bookings/client-booking-detail-screen';
import { ClientBookingsScreen } from '../src/features/client-bookings/client-bookings-screen';

import type { ClientBookingsApi } from '../src/features/client-bookings/client-bookings-api';
import type { ReactNode } from 'react';

jest.mock('@expo/ui/community/segmented-control', () => {
  const { Pressable, Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    SegmentedControl: ({
      values,
      onChange,
    }: {
      values: string[];
      onChange: (event: {
        nativeEvent: { selectedSegmentIndex: number };
      }) => void;
    }) =>
      values.map((label, index) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          onPress={() =>
            onChange({ nativeEvent: { selectedSegmentIndex: index } })
          }
        >
          <Text>{label}</Text>
        </Pressable>
      )),
  };
});

const userId = '9b3644f2-1add-4a1c-a0eb-19990b55e84d';
const bookingId = 'f4ada51c-08c2-4979-b540-05c27b38ce24';
const requestId = '6e305b7c-71ef-4a80-9fa2-2b8acf07f48b';
const instant = '2026-12-01T06:01:00Z';

const summary = {
  id: bookingId,
  kind: 'booking',
  bookingType: 'scheduled',
  status: 'paid_confirmed',
  scheduledFor: '2026-12-04T01:30:00Z',
  statusChangedAt: instant,
  barberName: 'Jamie',
  serviceName: 'Haircut',
  servicePriceCents: 4503,
  currency: 'AUD',
};
const booking = clientBookingDetailSchema.parse({
  ...summary,
  requestId,
  requestedAt: instant,
  serviceAddress: '10 Example Street, Sydney NSW 2000',
  paymentPresentation: 'captured',
  recoveryEndsAt: null,
  actions: ['cancel_booking'],
  cancellation: null,
});
const empty = clientBookingPageSchema.parse({ items: [], nextCursor: null });
const cursor = {
  segment: 'active',
  sortAt: instant,
  id: requestId,
  kind: 'request',
} as const;
const active = clientBookingPageSchema.parse({
  items: [{ ...summary, id: requestId, kind: 'request', status: 'requested' }],
  nextCursor: cursor,
});

function makeApi() {
  return {
    list: jest
      .fn<
        ReturnType<ClientBookingsApi['list']>,
        Parameters<ClientBookingsApi['list']>
      >()
      .mockResolvedValue(empty),
    detail: jest
      .fn<
        ReturnType<ClientBookingsApi['detail']>,
        Parameters<ClientBookingsApi['detail']>
      >()
      .mockResolvedValue(booking),
  };
}

function wrapper() {
  const query = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { gcTime: 0 },
    },
  });
  return function TestProvider({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={query}>{children}</QueryClientProvider>;
  };
}

const cancellationApi = {
  preview: jest.fn(),
  cancelBooking: jest.fn(),
  cancelRequest: jest.fn(),
};

test.each(BOOKING_STATUS)(
  'renders a client label and next step for %s',
  async (status) => {
    const api = makeApi();
    api.detail.mockResolvedValue({ ...booking, status, actions: [] });
    await render(
      <ClientBookingDetailScreen
        {...{ api, cancellationApi, bookingId, userId }}
        focused
      />,
      { wrapper: wrapper() },
    );
    expect(
      await screen.findByText(getBookingStatusPresentation(status).label),
    ).toBeTruthy();
    expect(screen.getByText(clientBookingNextStep[status])).toBeTruthy();
  },
);

test('Combined list opens request rows, loads the next page, changes segment and refreshes on focus', async () => {
  const api = makeApi();
  api.list
    .mockResolvedValueOnce(active)
    .mockResolvedValueOnce(
      clientBookingPageSchema.parse({ items: [summary], nextCursor: null }),
    );
  const onOpen = jest.fn();
  const props = { api, userId, onOpen };
  const view = await render(<ClientBookingsScreen {...props} focused />, {
    wrapper: wrapper(),
  });
  await fireEvent.press(
    await screen.findByRole('button', { name: 'View request' }),
  );
  expect(onOpen).toHaveBeenCalledWith(
    expect.objectContaining({ id: requestId, kind: 'request' }),
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Load more' }));
  await fireEvent.press(
    await screen.findByRole('button', { name: 'View booking' }),
  );
  expect(onOpen).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: bookingId, kind: 'booking' }),
  );
  expect(api.list).toHaveBeenNthCalledWith(
    2,
    'active',
    cursor,
    expect.any(AbortSignal),
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Upcoming' }));
  expect(
    await screen.findByText('You have no upcoming appointments.'),
  ).toBeTruthy();
  await view.rerender(<ClientBookingsScreen {...props} focused={false} />);
  await view.rerender(<ClientBookingsScreen {...props} focused />);
  await waitFor(() =>
    expect(
      api.list.mock.calls.filter(([segment]) => segment === 'upcoming'),
    ).toHaveLength(2),
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Past' }));
  expect(
    await screen.findByText(
      'Your past bookings and requests will appear here.',
    ),
  ).toBeTruthy();
});

test('List shows initial loading, an error and an empty result after retry', async () => {
  const api = makeApi();
  let reject!: (error: Error) => void;
  api.list.mockImplementationOnce(
    () =>
      new Promise((_, rejectRequest) => {
        reject = rejectRequest;
      }),
  );
  await render(
    <ClientBookingsScreen
      api={api}
      userId={userId}
      focused
      onOpen={jest.fn()}
    />,
    {
      wrapper: wrapper(),
    },
  );
  expect(screen.getByText('Loading bookings…')).toBeTruthy();
  reject(new Error('Offline'));
  expect(await screen.findByText('Could not load bookings.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(
    await screen.findByText('You have no active bookings or requests.'),
  ).toBeTruthy();
});

test('Payment being processed shows a hold and leaves payment and cancellation actions hidden', async () => {
  const api = makeApi();
  api.detail.mockResolvedValue({
    ...booking,
    status: 'accepted_pending_payment',
    paymentPresentation: 'held',
    actions: [],
  });
  await render(
    <ClientBookingDetailScreen
      {...{ api, cancellationApi, bookingId, userId }}
      focused
      onRecovery={jest.fn()}
    />,
    { wrapper: wrapper() },
  );
  expect(await screen.findByText('A$45.03 held on your card')).toBeTruthy();
  expect(screen.getByText(/We’re processing your payment/)).toBeTruthy();
  expect(screen.queryByText(/charged/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Cancel booking' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retry payment' })).toBeNull();
});

test('Failed capture explains what happened and opens recovery for the same request when authorized', async () => {
  const api = makeApi();
  api.detail.mockResolvedValue({
    ...booking,
    status: 'accepted_pending_payment',
    paymentPresentation: 'capture_failed',
    recoveryEndsAt: '2026-12-01T07:00:00Z',
    actions: ['retry_payment'],
  });
  const onRecovery = jest.fn();
  await render(
    <ClientBookingDetailScreen
      {...{ api, cancellationApi, bookingId, userId, onRecovery }}
      focused
    />,
    { wrapper: wrapper() },
  );
  expect(
    await screen.findByText(/payment didn’t go through. Retry by/),
  ).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Retry payment' }));
  expect(onRecovery).toHaveBeenCalledWith(requestId);
  expect(screen.queryByRole('button', { name: 'Cancel booking' })).toBeNull();
});

test('Verified paid booking shows its snapshot and uses the existing cancellation preview', async () => {
  const api = makeApi();
  cancellationApi.preview.mockRejectedValueOnce(new Error('Booking changed'));
  await render(
    <ClientBookingDetailScreen
      {...{ api, cancellationApi, bookingId, userId }}
      focused
    />,
    { wrapper: wrapper() },
  );
  expect(
    await screen.findByText('10 Example Street, Sydney NSW 2000'),
  ).toBeTruthy();
  expect(screen.getByText('A$45.03 charged')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel booking' }));
  await waitFor(() =>
    expect(cancellationApi.preview.mock.calls[0]?.[0]).toBe(bookingId),
  );
});

test('Unavailable booking has an empty state and no actions', async () => {
  const api = makeApi();
  api.detail.mockResolvedValue(null);
  await render(
    <ClientBookingDetailScreen
      {...{ api, cancellationApi, bookingId, userId }}
      focused
    />,
    { wrapper: wrapper() },
  );
  expect(await screen.findByText('This booking is unavailable.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Cancel booking' })).toBeNull();
});
