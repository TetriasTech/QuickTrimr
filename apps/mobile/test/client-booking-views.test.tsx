import { BOOKING_STATUS } from '@quicktrimr/shared';
import { getBookingStatusPresentation } from '@quicktrimr/ui/presentation';
import {
  clientBookingDetailSchema,
  clientBookingPageSchema,
} from '@quicktrimr/validation';
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';

import { clientBookingNextStep } from '../src/features/client-bookings/booking-presentation';
import { ClientBookingDetailScreen } from '../src/features/client-bookings/client-booking-detail-screen';
import { ClientBookingsScreen } from '../src/features/client-bookings/client-bookings-screen';

import type {
  ClientBookingsApi,
  ClientEtaEvent,
} from '../src/features/client-bookings/client-bookings-api';
import type { ClientBookingDetail } from '@quicktrimr/validation';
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
    watchEta: jest
      .fn<
        ReturnType<ClientBookingsApi['watchEta']>,
        Parameters<ClientBookingsApi['watchEta']>
      >()
      .mockImplementation(() => jest.fn()),
    watchStatus: jest
      .fn<
        ReturnType<ClientBookingsApi['watchStatus']>,
        Parameters<ClientBookingsApi['watchStatus']>
      >()
      .mockImplementation(() => jest.fn()),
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

async function openEtaBooking(
  status: ClientBookingDetail['status'] = 'on_the_way',
) {
  const api = makeApi();
  api.detail.mockResolvedValue({ ...booking, status, actions: [] });
  const renderBooking = (focused: boolean) => (
    <ClientBookingDetailScreen
      {...{ api, cancellationApi, bookingId, userId, focused }}
    />
  );
  const view = await render(renderBooking(true), { wrapper: wrapper() });
  await screen.findByText(getBookingStatusPresentation(status).label);
  const emit = async (event: ClientEtaEvent) => {
    const receive = api.watchEta.mock.calls.at(-1)?.[1];
    if (!receive) throw new Error('No client ETA subscription.');
    await act(async () => receive(event));
  };
  const signalStatus = async (next: ClientBookingDetail['status']) => {
    api.detail.mockResolvedValue({ ...booking, status: next, actions: [] });
    const refresh = api.watchStatus.mock.calls.at(-1)?.[1];
    if (!refresh) throw new Error('No booking status subscription.');
    await act(async () => refresh());
    await screen.findByText(getBookingStatusPresentation(next).label);
  };
  return {
    api,
    emit,
    signalStatus,
    setFocused: (focused: boolean) => view.rerender(renderBooking(focused)),
  };
}

function etaEvent(
  etaMinutes: number,
  updated: number,
  expiry = updated + 180_000,
): ClientEtaEvent {
  return {
    type: 'estimate',
    estimate: {
      bookingId,
      etaMinutes,
      etaUpdatedAt: new Date(updated).toISOString(),
      etaExpiresAt: new Date(expiry).toISOString(),
    },
  };
}

test('Confirmed detail enters ETA on a fresh status read and shows a valid estimate with source and time', async () => {
  const { api, emit, signalStatus } = await openEtaBooking('paid_confirmed');
  expect(api.watchEta).not.toHaveBeenCalled();
  expect(screen.queryByText('Arrival estimate')).toBeNull();
  await signalStatus('on_the_way');
  expect(screen.getByText('ETA unavailable.')).toBeVisible();
  await emit({ type: 'connection', connected: true });
  const now = Date.now();
  await emit(etaEvent(7, now));
  expect(screen.getByText('7 min')).toBeVisible();
  expect(screen.getByText(/Updated/)).toBeVisible();
  expect(screen.getByText('Google Maps')).toBeVisible();
  // A new message can't overwrite a newer estimate with an earlier calculation.
  await emit(etaEvent(33, now - 1));
  expect(screen.queryByText('33 min')).toBeNull();
  expect(api.detail).toHaveBeenCalledTimes(2);
});

test('A status signal supersedes an earlier read that captured the old status', async () => {
  const { api, signalStatus } = await openEtaBooking('paid_confirmed');
  let finish!: (detail: ClientBookingDetail) => void;
  let interrupted!: AbortSignal;
  api.detail.mockImplementationOnce(
    (_id, signal) =>
      new Promise((resolve) => {
        interrupted = signal;
        finish = resolve;
      }),
  );
  const refresh = api.watchStatus.mock.calls[0]?.[1];
  if (!refresh) throw new Error('No booking status subscription.');
  await act(async () => refresh());
  await signalStatus('on_the_way');
  expect(interrupted.aborted).toBe(true);
  await act(async () => finish(booking));
  expect(screen.getByText('ETA unavailable.')).toBeVisible();
  expect(
    screen.queryByText(getBookingStatusPresentation('paid_confirmed').label),
  ).toBeNull();
});

test('Disconnect, consent revision and server expiry clear the ETA without a stale fallback', async () => {
  jest.useFakeTimers();
  try {
    const { api, emit } = await openEtaBooking();
    const now = Date.now();
    await emit({ type: 'connection', connected: true });
    await emit(etaEvent(6, now - 4));
    expect(screen.getByText('6 min')).toBeVisible();

    await emit({ type: 'connection', connected: false });
    expect(screen.getByText('ETA unavailable.')).toBeVisible();
    expect(
      screen.getByText(getBookingStatusPresentation('on_the_way').label),
    ).toBeVisible();
    await emit({ type: 'connection', connected: true });
    await emit(etaEvent(6, now - 4));
    expect(screen.queryByText('6 min')).toBeNull();

    await emit(etaEvent(5, now - 3));
    await emit({
      type: 'unavailable',
      invalidatedAt: new Date(now - 2).toISOString(),
    });
    expect(screen.queryByText('5 min')).toBeNull();
    await emit(etaEvent(5, now - 2));
    expect(screen.getByText('ETA unavailable.')).toBeVisible();
    await emit(etaEvent(4, now - 1, now + 10_000));
    expect(screen.getByText('4 min')).toBeVisible();
    await act(async () => jest.advanceTimersByTime(9999));
    expect(screen.getByText('4 min')).toBeVisible();
    await act(async () => jest.advanceTimersByTime(1));
    expect(screen.getByText('ETA unavailable.')).toBeVisible();
    expect(screen.queryByText('Google Maps')).toBeNull();
    expect(api.detail).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('Backgrounding or leaving the route disposes the ETA and reopening starts unavailable', async () => {
  const { api, emit, setFocused } = await openEtaBooking();
  await emit({ type: 'connection', connected: true });
  await emit(etaEvent(8, Date.now()));
  expect(screen.getByText('8 min')).toBeVisible();
  try {
    await act(async () => focusManager.setFocused(false));
    expect(api.watchEta.mock.results[0]?.value).toHaveBeenCalled();
    expect(screen.getByText('ETA unavailable.')).toBeVisible();
    await act(async () => focusManager.setFocused(true));
    await waitFor(() => expect(api.watchEta).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('8 min')).toBeNull();

    await emit({ type: 'connection', connected: true });
    await emit(etaEvent(9, Date.now()));
    await setFocused(false);
    expect(api.watchEta.mock.results[1]?.value).toHaveBeenCalled();
    await setFocused(true);
    expect(screen.getByText('ETA unavailable.')).toBeVisible();
    expect(screen.queryByText('9 min')).toBeNull();
  } finally {
    await act(async () => focusManager.setFocused(undefined));
  }
});

test.each(['arrived', 'completed', 'cancelled', 'disputed'] as const)(
  'leaving on the way for %s removes the estimate while preserving booking status',
  async (status) => {
    const { api, emit, signalStatus } = await openEtaBooking();
    await emit({ type: 'connection', connected: true });
    await emit(etaEvent(8, Date.now()));
    expect(screen.getByText('8 min')).toBeVisible();
    await signalStatus(status);
    expect(screen.queryByText('Arrival estimate')).toBeNull();
    expect(api.watchEta.mock.results[0]?.value).toHaveBeenCalled();
  },
);

test('Booking detail keeps loading and retry states while ETA is unavailable', async () => {
  const api = makeApi();
  let fail!: (value: Error) => void;
  api.detail.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  await render(
    <ClientBookingDetailScreen
      {...{ api, cancellationApi, bookingId, userId }}
      focused
    />,
    { wrapper: wrapper() },
  );
  expect(screen.getByText('Loading booking…')).toBeVisible();
  expect(api.watchEta).not.toHaveBeenCalled();
  await act(async () => fail(new Error('Offline')));
  expect(
    await screen.findByText('Could not check this booking.'),
  ).toBeVisible();
  api.detail.mockResolvedValue({ ...booking, status: 'on_the_way' });
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('ETA unavailable.')).toBeVisible();
});
