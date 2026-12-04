import { BOOKING_STATUS } from '@quicktrimr/shared';
import { getBookingStatusPresentation } from '@quicktrimr/ui/presentation';
import {
  barberBookingDetailSchema,
  integerCentsSchema,
} from '@quicktrimr/validation';
import {
  QueryClient,
  QueryClientProvider,
  focusManager,
} from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import * as Linking from 'expo-linking';
import * as Location from 'expo-location';
import { Alert } from 'react-native';

import { BarberBookingStatusScreen } from '../src/features/barber-inbox/barber-booking-status-screen';
import { BarberInboxScreen } from '../src/features/barber-inbox/barber-inbox-screen';
import { formatBookingTime } from '../src/features/bookings/booking-time';
import { EdgeFunctionError } from '../src/lib/api/invoke-edge-function';

import type {
  BarberBookingsApi,
  BookingRefresh,
} from '../src/features/barber-bookings/barber-bookings-api';
import type { BarberInboxApi } from '../src/features/barber-inbox/barber-inbox-api';
import type {
  BarberRequestInboxWithJobSlot,
  OwnAvailableNowState,
} from '@quicktrimr/validation';

jest.mock('expo-linking', () => ({
  ...jest.requireActual('expo-linking'),
  openURL: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('expo-location', () => ({
  Accuracy: { High: 4 },
  requestForegroundPermissionsAsync: jest.fn(),
  getForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const bookingId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const serverNow = '2026-11-23T00:00:00Z';
const bookingDetail = barberBookingDetailSchema.parse({
  id: bookingId,
  status: 'accepted_pending_payment',
  bookingType: 'available_now',
  scheduledFor: null,
  statusChangedAt: serverNow,
  suburb: 'Carlton',
  serviceName: 'Skin Fade',
  grossCents: 4503,
  barberNetCents: 3603,
  currency: 'AUD',
  actions: [],
});
const request = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  bookingType: 'available_now',
  status: 'pending',
  serviceName: 'Skin Fade',
  priceCents: integerCentsSchema.parse(4503),
  clientDisplayName: 'Sam R.',
  clientRating: null,
  distanceBand: '2-5km',
  suburb: 'Carlton',
  scheduledFor: null,
  expiresAt: '2026-11-23T00:05:00Z',
} satisfies BarberRequestInboxWithJobSlot['requests'][number];
const scheduled = {
  ...request,
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  bookingType: 'scheduled',
  serviceName: 'Beard Trim',
  distanceBand: null,
  scheduledFor: '2026-11-24T00:00:00Z',
  expiresAt: '2026-11-23T01:25:00Z',
} satisfies BarberRequestInboxWithJobSlot['requests'][number];
const availability = {
  serverNow,
  config: { minRadiusKm: 1, maxRadiusKm: 50, maxHours: 12 },
  onboardingEligible: true,
  reliability: {
    level: 'good_standing',
    cooldownUntil: null,
    recoveryEligibleAt: null,
    reviewRequired: false,
    requiresHumanReinstatement: false,
    availableNowAllowed: true,
  },
  session: null,
} satisfies OwnAvailableNowState;

function page(overrides: Partial<BarberRequestInboxWithJobSlot> = {}) {
  return {
    serverNow,
    requests: [request, scheduled],
    nextCursor: null,
    hasActiveAvailableNowJob: false,
    ...overrides,
  } satisfies BarberRequestInboxWithJobSlot;
}

function mockApi(first = page()) {
  return {
    read: jest
      .fn<
        ReturnType<BarberInboxApi['read']>,
        Parameters<BarberInboxApi['read']>
      >()
      .mockResolvedValue(first),
    readAvailability: jest
      .fn<
        ReturnType<BarberInboxApi['readAvailability']>,
        Parameters<BarberInboxApi['readAvailability']>
      >()
      .mockResolvedValue(availability),
    accept: jest
      .fn<ReturnType<BarberInboxApi['accept']>, [string]>()
      .mockImplementation(async (requestId) => ({
        requestId,
        bookingId,
        requestStatus: 'accepted',
        bookingStatus: 'accepted_pending_payment',
      })),
    decline: jest
      .fn<ReturnType<BarberInboxApi['decline']>, [string]>()
      .mockImplementation(async (requestId) => ({
        requestId,
        status: 'declined',
      })),
    cancellation: {
      preview: jest.fn<
        ReturnType<BarberInboxApi['cancellation']['preview']>,
        [string]
      >(),
      confirm: jest.fn<
        ReturnType<BarberInboxApi['cancellation']['confirm']>,
        [string, string]
      >(),
    },
    readBookingDetail: jest
      .fn<
        ReturnType<BarberBookingsApi['detail']>,
        Parameters<BarberBookingsApi['detail']>
      >()
      .mockResolvedValue(bookingDetail),
  };
}

async function mount(api: BarberInboxApi) {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const onAvailability = jest.fn();
  const onBooking = jest.fn();
  const view = (focused: boolean) => (
    <QueryClientProvider client={cache}>
      <BarberInboxScreen
        api={api}
        focused={focused}
        userId={userId}
        onAvailability={onAvailability}
        onBooking={onBooking}
      />
    </QueryClientProvider>
  );
  const rendered = await render(view(true));
  return { rendered, view, onAvailability, onBooking };
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'setImmediate'] });
});

afterEach(async () => {
  await cleanup();
  jest.restoreAllMocks();
  jest.useRealTimers();
  focusManager.setFocused(undefined);
});

test('shows both request types and safe card details with an occupied-slot reason for Available Now only', async () => {
  const privateFields = {
    address: '99 Synthetic Private Road',
    phone: '+61400000000',
    email: 'contact@example.invalid',
  };
  const overshared = { ...request, ...privateFields };
  const api = mockApi(
    page({
      hasActiveAvailableNowJob: true,
      requests: [overshared, scheduled],
    }),
  );
  await mount(api);
  expect(await screen.findByText('Available Now')).toBeOnTheScreen();
  expect(screen.getByText('Scheduled')).toBeOnTheScreen();
  expect(screen.getByText('Skin Fade')).toBeOnTheScreen();
  expect(screen.getByText('Beard Trim')).toBeOnTheScreen();
  expect(screen.getAllByText(/45\.03/)).toHaveLength(2);
  expect(screen.getAllByText('Sam R.')).toHaveLength(2);
  expect(screen.getByText('Carlton · 2–5 km away')).toBeOnTheScreen();
  expect(screen.getByText('Carlton')).toBeOnTheScreen();
  expect(screen.getByText('Requested time')).toBeOnTheScreen();
  expect(screen.getByText(/November 2026/)).toBeOnTheScreen();
  expect(screen.getAllByLabelText(/Time to respond /)).toHaveLength(2);
  expect(screen.getByText(/This request can’t be accepted/)).toBeOnTheScreen();
  expect(
    screen.getByRole('button', { name: 'Accept Skin Fade' }),
  ).toBeDisabled();
  expect(
    screen.getByRole('button', { name: 'Decline Skin Fade' }),
  ).toBeEnabled();
  expect(
    screen.getByRole('button', { name: 'Accept Beard Trim' }),
  ).toBeEnabled();
  expect(api.readAvailability).not.toHaveBeenCalled();
  for (const privateValue of Object.values(privateFields)) {
    expect(
      screen.queryByText(privateValue, { includeHiddenElements: true }),
    ).toBeNull();
    expect(
      screen.queryByLabelText(privateValue, { includeHiddenElements: true }),
    ).toBeNull();
  }
});

test('marks expiry in place at the displayed deadline and conceals the request details', async () => {
  const api = mockApi(
    page({ requests: [{ ...request, expiresAt: '2026-11-23T00:00:02Z' }] }),
  );
  await mount(api);
  expect(await screen.findByText('Skin Fade')).toBeOnTheScreen();
  await act(async () => {
    jest.advanceTimersByTime(1000);
  });
  expect(screen.queryByText('Request expired')).toBeNull();
  await act(async () => {
    jest.advanceTimersByTime(1100);
  });
  expect(screen.getByText('Request expired')).toBeOnTheScreen();
  expect(screen.queryByText('Sam R.')).toBeNull();
  expect(screen.queryByText(/Carlton/)).toBeNull();
  expect(screen.queryByRole('button', { name: /accept|decline/i })).toBeNull();
  expect(api.read).toHaveBeenCalledTimes(1);
});

test('loads the continuation and starts at page one on route focus and app foreground', async () => {
  const cursor = { expiresAt: request.expiresAt, requestId: request.id };
  const first = page({
    requests: [request],
    nextCursor: cursor,
    hasActiveAvailableNowJob: true,
  });
  const api = mockApi(first);
  api.read
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(
      page({ requests: [scheduled], hasActiveAvailableNowJob: true }),
    )
    .mockResolvedValue(
      page({ requests: [{ ...request, serviceName: 'New Cut' }] }),
    );
  const { rendered, view } = await mount(api);
  expect(
    await screen.findByText(/This request can’t be accepted/),
  ).toBeOnTheScreen();
  await fireEvent.press(
    screen.getByRole('button', { name: 'Load more requests' }),
  );
  expect(await screen.findByText('Beard Trim')).toBeOnTheScreen();
  expect(api.read.mock.calls.map(([after]) => after)).toEqual([null, cursor]);
  await rendered.rerender(view(false));
  await rendered.rerender(view(true));
  expect(await screen.findByText('New Cut')).toBeOnTheScreen();
  expect(screen.queryByText('Beard Trim')).toBeNull();
  expect(screen.queryByText(/This request can’t be accepted/)).toBeNull();
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  await waitFor(() =>
    expect(api.read.mock.calls.map(([after]) => after)).toEqual([
      null,
      cursor,
      null,
      null,
    ]),
  );
});

test.each([true, false])(
  'distinguishes the loaded empty state when session is active=%s',
  async (isActive) => {
    const api = mockApi(page({ requests: [] }));
    if (isActive)
      api.readAvailability.mockResolvedValue({
        ...availability,
        session: {
          id: userId,
          status: 'active',
          isActive,
          radiusKm: 8,
          availableUntil: request.expiresAt,
          locationSource: 'manual',
          approximateArea: { id: 'sal:test', label: 'Carlton' },
        },
      });
    const { onAvailability } = await mount(api);
    if (isActive) {
      expect(
        await screen.findByText(/New requests will appear here/),
      ).toBeOnTheScreen();
      expect(
        screen.queryByRole('button', { name: 'Manage availability' }),
      ).toBeNull();
    } else {
      expect(
        await screen.findByText(/You’re not Available Now/),
      ).toBeOnTheScreen();
      await fireEvent.press(
        screen.getByRole('button', { name: 'Manage availability' }),
      );
      expect(onAvailability).toHaveBeenCalledTimes(1);
    }
  },
);

test('shows initial loading, reports the request error and retries', async () => {
  const api = mockApi();
  let reject!: (reason: Error) => void;
  api.read.mockImplementationOnce(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  await mount(api);
  expect(screen.getByText('Checking booking requests…')).toBeOnTheScreen();
  await act(async () => reject(new Error('Synthetic connection error')));
  expect(
    await screen.findByText('Could not refresh booking requests.'),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Skin Fade')).toBeOnTheScreen();
});

function alertSpy() {
  return jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
}

async function activateAcceptance() {
  await fireEvent(
    await screen.findByRole('button', { name: 'Accept Skin Fade' }),
    'accessibilityAction',
    { nativeEvent: { actionName: 'activate' } },
  );
}

function touch(pageX: number, pageY = 50) {
  return { nativeEvent: { pageX, pageY } };
}

async function layoutAcceptSlider() {
  const slider = await screen.findByRole('button', {
    name: 'Accept Skin Fade',
  });
  await fireEvent(slider, 'layout', {
    nativeEvent: { layout: { width: 300 } },
  });
  return screen.getAllByTestId('accept-request-thumb')[0]!;
}

test('a completed swipe accepts once, refreshes the inbox and opens the returned booking', async () => {
  const alert = alertSpy();
  const api = mockApi();
  let settle!: (value: Awaited<ReturnType<BarberInboxApi['accept']>>) => void;
  api.accept.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        settle = resolve;
      }),
  );
  const { onBooking } = await mount(api);
  const thumb = await layoutAcceptSlider();
  await fireEvent(thumb, 'responderGrant', touch(30));
  await fireEvent(thumb, 'responderRelease', touch(30));
  expect(api.accept).not.toHaveBeenCalled();
  await fireEvent(thumb, 'responderGrant', touch(30));
  await fireEvent(thumb, 'responderRelease', touch(120));
  expect(api.accept).not.toHaveBeenCalled();
  await fireEvent(thumb, 'responderGrant', touch(30));
  await fireEvent(thumb, 'responderMove', touch(275));
  await fireEvent(thumb, 'responderTerminate', touch(275));
  await fireEvent(thumb, 'responderRelease', touch(275));
  expect(api.accept).not.toHaveBeenCalled();
  await fireEvent(thumb, 'responderGrant', touch(30));
  await fireEvent(thumb, 'responderMove', touch(275));
  expect(api.accept).not.toHaveBeenCalled();
  await fireEvent(thumb, 'responderRelease', touch(275));
  await activateAcceptance();
  expect(alert).not.toHaveBeenCalled();
  expect(api.accept).toHaveBeenCalledTimes(1);
  expect(api.accept).toHaveBeenCalledWith(request.id);
  expect(
    screen.getByRole('button', { name: 'Accept Skin Fade' }),
  ).toBeDisabled();
  expect(
    screen.getByRole('button', { name: 'Decline Skin Fade' }),
  ).toBeDisabled();
  api.read.mockResolvedValue(
    page({ requests: [scheduled], hasActiveAvailableNowJob: true }),
  );
  await act(async () =>
    settle({
      requestId: request.id,
      bookingId,
      requestStatus: 'accepted',
      bookingStatus: 'accepted_pending_payment',
    }),
  );
  expect(
    await screen.findByText('Request accepted. Payment pending.'),
  ).toBeOnTheScreen();
  expect(screen.queryByText('Skin Fade')).toBeNull();
  expect(api.read).toHaveBeenCalledTimes(2);
  await fireEvent.press(
    screen.getByRole('button', { name: 'View booking status' }),
  );
  expect(onBooking).toHaveBeenCalledWith(bookingId);
});

test('declines once even through a network wait and refreshes the first page', async () => {
  const alert = alertSpy();
  const api = mockApi();
  let settle!: (value: Awaited<ReturnType<BarberInboxApi['decline']>>) => void;
  api.decline.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        settle = resolve;
      }),
  );
  await mount(api);
  const decline = await screen.findByRole('button', {
    name: 'Decline Beard Trim',
  });
  await fireEvent.press(decline);
  await fireEvent.press(decline);
  expect(alert).not.toHaveBeenCalled();
  expect(api.decline).toHaveBeenCalledTimes(1);
  expect(api.decline).toHaveBeenCalledWith(scheduled.id);
  expect(
    screen.getByRole('button', { name: 'Accept Beard Trim' }),
  ).toBeDisabled();
  expect(decline).toBeDisabled();
  api.read.mockResolvedValue(page({ requests: [request] }));
  await act(async () =>
    settle({ requestId: scheduled.id, status: 'declined' }),
  );
  expect(await screen.findByText('Request declined.')).toBeOnTheScreen();
  expect(screen.queryByText('Beard Trim')).toBeNull();
  expect(api.read.mock.calls.map(([cursor]) => cursor)).toEqual([null, null]);
});

test.each([
  ['request_not_pending', 'This request is no longer available.'],
  [
    'active_job_exists',
    'Finish your current Available Now job before accepting another.',
  ],
])('explains the server conflict %s and reloads', async (code, message) => {
  const api = mockApi();
  api.accept.mockRejectedValueOnce(new EdgeFunctionError(409, { error: code }));
  await mount(api);
  api.read.mockResolvedValue(
    page(
      code === 'active_job_exists'
        ? { hasActiveAvailableNowJob: true }
        : { requests: [scheduled] },
    ),
  );
  await activateAcceptance();
  expect(await screen.findByText(message)).toBeOnTheScreen();
  expect(api.read).toHaveBeenCalledTimes(2);
  if (code === 'active_job_exists') {
    expect(
      screen.getByRole('button', { name: 'Accept Skin Fade' }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Decline Skin Fade' }),
    ).toBeEnabled();
  } else expect(screen.queryByText('Skin Fade')).toBeNull();
});

test.each([
  [401, 'unauthorized', 'Sign in again to respond to booking requests.'],
  [403, 'forbidden', 'You don’t have access to respond to this request.'],
  [
    422,
    'validation_failed',
    'This response couldn’t be sent. Try again from the refreshed list.',
  ],
  [
    500,
    'internal_error',
    'Could not verify the response. Check the refreshed requests before trying again.',
  ],
] as const)(
  'reports a %s failure and reloads without repeating the action',
  async (status, error, message) => {
    const api = mockApi();
    api.decline.mockRejectedValueOnce(new EdgeFunctionError(status, { error }));
    await mount(api);
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Decline Beard Trim' }),
    );
    expect(await screen.findByText(message)).toBeOnTheScreen();
    expect(api.decline).toHaveBeenCalledTimes(1);
    expect(api.read).toHaveBeenCalledTimes(2);
  },
);

const reliabilityCases = [
  {
    level: 'limited',
    allowed: false,
    suspended: false,
    message: /Available Now is paused until/,
  },
  {
    level: 'suspended',
    allowed: false,
    suspended: true,
    message: /Human reinstatement is required/,
  },
  {
    level: 'restricted',
    allowed: true,
    suspended: false,
    message: /You can use Available Now/,
  },
] as const;

test.each(reliabilityCases)(
  'refreshes standing after a conflict and preserves decline for $level',
  async ({ level, allowed, suspended, message }) => {
    const api = mockApi();
    api.accept.mockRejectedValueOnce(
      new EdgeFunctionError(409, { error: 'barber_unavailable' }),
    );
    api.readAvailability.mockResolvedValue({
      ...availability,
      reliability: {
        ...availability.reliability,
        level,
        availableNowAllowed: allowed,
        requiresHumanReinstatement: suspended,
        cooldownUntil: level === 'limited' ? scheduled.expiresAt : null,
      },
    });
    await mount(api);
    await activateAcceptance();
    expect(await screen.findByText(message)).toBeOnTheScreen();
    expect(api.readAvailability).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Decline Skin Fade' }),
      ).toBeEnabled(),
    );
    if (allowed)
      expect(
        screen.getByRole('button', { name: 'Accept Skin Fade' }),
      ).toBeEnabled();
    else
      expect(
        screen.getByRole('button', { name: 'Accept Skin Fade' }),
      ).toBeDisabled();
    if (suspended)
      expect(
        screen.getByRole('button', { name: 'Accept Beard Trim' }),
      ).toBeDisabled();
    else
      expect(
        screen.getByRole('button', { name: 'Accept Beard Trim' }),
      ).toBeEnabled();
  },
);

test('does not submit when the request expires during a swipe', async () => {
  const api = mockApi(
    page({ requests: [{ ...request, expiresAt: '2026-11-23T00:00:02Z' }] }),
  );
  await mount(api);
  const thumb = await layoutAcceptSlider();
  await fireEvent(thumb, 'responderGrant', touch(30));
  const finish = thumb.props.onResponderRelease;
  await act(async () => {
    jest.advanceTimersByTime(2100);
    finish(touch(275));
  });
  expect(api.accept).not.toHaveBeenCalled();
  expect(screen.getByText('Request expired')).toBeOnTheScreen();
  expect(
    screen.queryByRole('button', { name: 'Decline Skin Fade' }),
  ).toBeNull();
});

test('checks the persisted booking status, retries errors and handles an unavailable booking', async () => {
  const api = mockApi();
  let reject!: (error: Error) => void;
  api.readBookingDetail.mockResolvedValueOnce(null).mockImplementationOnce(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const view = (id: string) => (
    <QueryClientProvider client={cache}>
      <BarberBookingStatusScreen
        read={api.readBookingDetail}
        bookingId={id}
        focused
        userId={userId}
        onInbox={jest.fn()}
      />
    </QueryClientProvider>
  );
  const status = await render(view(request.id));
  expect(
    await screen.findByText('This booking is unavailable.'),
  ).toBeOnTheScreen();
  await status.rerender(view(bookingId));
  expect(screen.getByText('Checking booking status…')).toBeOnTheScreen();
  await act(async () => reject(new Error('Synthetic connection error')));
  expect(
    await screen.findByText('Could not check the booking status.'),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Payment pending')).toBeOnTheScreen();
  expect(
    screen.getByText(/Wait for booking confirmation before travelling/),
  ).toBeOnTheScreen();
  expect(screen.queryByText(/client was charged|payment received/i)).toBeNull();
});

test.each([
  ['captured', 'paid_confirmed', 'Payment was received for this booking.'],
  [
    'capture_failed',
    'accepted_pending_payment',
    'Payment could not be collected. Wait for booking confirmation before travelling.',
  ],
] as const)(
  'shows the accepting barber notice for %s',
  async (captureNotice, status, message) => {
    const api = mockApi();
    api.readBookingDetail.mockResolvedValue({
      ...bookingDetail,
      status,
      captureNotice,
    });
    const cache = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    await render(
      <QueryClientProvider client={cache}>
        <BarberBookingStatusScreen
          read={api.readBookingDetail}
          bookingId={bookingId}
          userId={userId}
          focused
          onInbox={jest.fn()}
        />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(message)).toBeOnTheScreen();
    if (captureNotice === 'capture_failed')
      expect(screen.getByText('Payment pending')).toBeOnTheScreen();
  },
);

const barberPreview = {
  bookingId,
  refundCents: integerCentsSchema.parse(4503),
  barberInconvenienceCents: 0,
  ruleApplied: 'RULE-CANCEL-04',
  recordsReliabilityOffence: true,
  reliability: {
    ...availability.reliability,
    level: 'limited',
    availableNowAllowed: false,
    cooldownUntil: '2026-11-23T01:00:00Z',
    recoveryEligibleAt: '2026-12-23T00:00:00Z',
    suspensionReviewEligible: false,
  },
  reviewToken: 'a'.repeat(64),
} satisfies Awaited<ReturnType<BarberInboxApi['cancellation']['preview']>>;

async function mountCancellableBooking(api: ReturnType<typeof mockApi>) {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  api.readBookingDetail.mockResolvedValue({
    ...bookingDetail,
    status: 'paid_confirmed',
    actions: ['cancel_booking'],
  });
  await render(
    <QueryClientProvider client={cache}>
      <BarberBookingStatusScreen
        read={api.readBookingDetail}
        cancellation={api.cancellation}
        bookingId={bookingId}
        userId={userId}
        focused
        onInbox={jest.fn()}
      />
    </QueryClientProvider>,
  );
  return screen.findByRole('button', { name: 'Cancel booking' });
}

test('shows the barber’s refund, standing and separate dates before submitting once', async () => {
  const api = mockApi();
  const alert = alertSpy();
  const { reviewToken, ...effect } = barberPreview;
  api.cancellation.preview.mockResolvedValue(barberPreview);
  api.cancellation.confirm.mockResolvedValue({
    ...effect,
    capturedCents: barberPreview.refundCents,
    platformRetainedCents: integerCentsSchema.parse(0),
    refundStatus: 'pending',
    status: 'cancelled',
  });
  await fireEvent.press(await mountCancellableBooking(api));
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  const [, copy, buttons] = alert.mock.lastCall!;
  expect(copy).toMatch(/full A\$45\.03 refund\. You receive A\$0\.00/);
  expect(copy).toContain('Standing after cancellation: Limited.');
  expect(copy).toContain('Estimated Available Now pause until');
  expect(copy).toContain('Eligible for good standing');
  expect(buttons?.[1]?.style).toEqual('destructive');
  expect(api.cancellation.confirm).not.toHaveBeenCalled();
  await act(async () => {
    buttons?.[1]?.onPress?.();
    buttons?.[1]?.onPress?.();
  });
  expect(api.cancellation.confirm).toHaveBeenCalledTimes(1);
  expect(api.cancellation.confirm).toHaveBeenCalledWith(bookingId, reviewToken);
  expect(await screen.findByText('Booking cancelled')).toBeOnTheScreen();
  expect(screen.getByText(/refund is being processed/)).toBeOnTheScreen();
  expect(
    screen.getByText(/Standing at cancellation: Limited/),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Cancel booking' })).toBeNull();
});

test.each([
  ['review_changed', /The cancellation impact changed/],
  ['booking_not_cancellable', /You can no longer cancel this booking/],
] as const)(
  'shows %s, refreshes and avoids a repeat submission',
  async (error, message) => {
    const api = mockApi();
    const alert = alertSpy();
    api.cancellation.preview.mockResolvedValue({
      ...barberPreview,
      ruleApplied: 'RULE-CANCEL-02',
      recordsReliabilityOffence: false,
      reliability: {
        ...barberPreview.reliability,
        level: 'good_standing',
        availableNowAllowed: true,
        cooldownUntil: null,
        recoveryEligibleAt: null,
      },
    });
    api.cancellation.confirm.mockRejectedValue(
      new EdgeFunctionError(409, { error }),
    );
    await fireEvent.press(await mountCancellableBooking(api));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert.mock.lastCall?.[1]).toContain(
      'No reliability penalty applies',
    );
    await act(async () => alert.mock.lastCall?.[2]?.[0]?.onPress?.());
    expect(api.cancellation.confirm).not.toHaveBeenCalled();

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Cancel booking' }),
    );
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
    await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.());
    expect(await screen.findByText(message)).toBeOnTheScreen();
    expect(api.readBookingDetail).toHaveBeenCalledTimes(2);
    expect(api.cancellation.confirm).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(2);
  },
);

test.each(BOOKING_STATUS)('renders booking status %s', async (status) => {
  const api = mockApi();
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  api.readBookingDetail.mockResolvedValue({ ...bookingDetail, status });
  await render(
    <QueryClientProvider client={cache}>
      <BarberBookingStatusScreen
        read={api.readBookingDetail}
        bookingId={bookingId}
        userId={userId}
        focused
        onInbox={jest.fn()}
      />
    </QueryClientProvider>,
  );
  expect(
    await screen.findByText(getBookingStatusPresentation(status).label),
  ).toBeOnTheScreen();
  expect(screen.getByText('Booked price A$45.03')).toBeOnTheScreen();
  expect(screen.getByText('Original net A$36.03')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Cancel booking' })).toBeNull();
});

const privateClient = {
  displayName: 'Synthetic Client',
  phone: '+61400000000',
  address: {
    line1: '10 Example Street',
    unit: '2',
    suburb: 'Carlton',
    state: 'VIC',
    postcode: '3053',
  },
  accessNotes: 'Use the synthetic side entry.',
};

async function openTravelBooking(
  eta?: BarberBookingsApi['eta'],
  complete?: BarberBookingsApi['complete'],
) {
  const initial = barberBookingDetailSchema.parse({
    ...bookingDetail,
    status: 'paid_confirmed',
    actions: complete
      ? ['mark_on_the_way', 'mark_job_complete']
      : ['mark_on_the_way'],
    client: privateClient,
  });
  const api = mockApi();
  const travel = jest.fn<
    ReturnType<BarberBookingsApi['travel']>,
    Parameters<BarberBookingsApi['travel']>
  >();
  let event!: (value: BookingRefresh) => void;
  const watch: BarberBookingsApi['watch'] = (_id, notify) => {
    event = notify;
    return () => undefined;
  };
  api.readBookingDetail.mockResolvedValue(initial);
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  await render(
    <QueryClientProvider client={cache}>
      <BarberBookingStatusScreen
        read={api.readBookingDetail}
        watch={watch}
        travel={travel}
        {...(eta ? { eta } : {})}
        {...(complete ? { complete } : {})}
        bookingId={bookingId}
        userId={userId}
        focused
        onInbox={jest.fn()}
      />
    </QueryClientProvider>,
  );
  await act(async () => event('connected'));
  await screen.findByRole('button', { name: 'Directions' });
  return { api, travel, event, initial };
}

test('only server-authorized bookings offer completion', async () => {
  const { api, event, initial } = await openTravelBooking(undefined, jest.fn());
  expect(
    screen.getByRole('button', { name: 'Mark job complete' }),
  ).toBeTruthy();

  for (const status of BOOKING_STATUS.filter(
    (value) => value !== 'paid_confirmed',
  )) {
    api.readBookingDetail.mockResolvedValue({
      ...bookingDetail,
      status,
      actions: [],
    });
    await act(async () => event('changed'));
    await waitFor(() =>
      expect(
        screen.getByText(getBookingStatusPresentation(status).label),
      ).toBeTruthy(),
    );
    expect(
      screen.queryByRole('button', { name: 'Mark job complete' }),
    ).toBeNull();
  }
  api.readBookingDetail.mockResolvedValue({
    ...initial,
    actions: ['mark_on_the_way'],
  });
  await act(async () => event('changed'));
  await screen.findByRole('button', { name: 'I’m on my way' });
  expect(
    screen.queryByRole('button', { name: 'Mark job complete' }),
  ).toBeNull();
});

test('completion requires confirmation and explains the persisted deadline and balance', async () => {
  const alert = alertSpy();
  const clientRespondBy = '2026-11-23T01:43:00Z';
  const receipt = {
    bookingId,
    status: 'completed_by_barber',
    clientRespondBy,
    earningStatus: 'pending',
  } as const;
  let finish!: () => void;
  const complete = jest.fn(
    () =>
      new Promise<typeof receipt>((resolve) => {
        finish = () => resolve(receipt);
      }),
  );
  const { api } = await openTravelBooking(undefined, complete);
  const action = { name: 'Mark job complete' };
  await fireEvent.press(screen.getByRole('button', action));
  expect(alert.mock.lastCall?.[0]).toBe('Mark this job complete?');
  expect(complete).not.toHaveBeenCalled();
  await act(async () => alert.mock.lastCall?.[2]?.[0]?.onPress?.());
  expect(complete).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('button', action));
  const confirm = alert.mock.lastCall?.[2]?.[1]?.onPress;
  await act(async () => {
    confirm?.();
    confirm?.();
  });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(complete).toHaveBeenCalledWith(bookingId);
  expect(
    screen.getByRole('button', { name: 'Marking job complete…' }),
  ).toBeDisabled();
  expect(screen.queryByText('Completed by barber')).toBeNull();

  api.readBookingDetail.mockResolvedValue({
    ...bookingDetail,
    status: 'completed_by_barber',
    clientRespondBy,
  });
  await act(async () => finish());
  await screen.findByText('Waiting for customer response');
  expect(
    screen.getByText(
      `Your customer can confirm or dispute by ${formatBookingTime(clientRespondBy)}.`,
    ),
  ).toBeTruthy();
  expect(
    screen.getByText(
      /completes automatically.*QuickTrimr balance\. Bank payouts are processed separately\./s,
    ),
  ).toBeTruthy();
  expect(
    screen.getByText(
      'If your customer disputes, the earning stays pending during review.',
    ),
  ).toBeTruthy();
  expect(screen.queryByRole('button', action)).toBeNull();
});

test('a client completing while the dialog is open is reconciled from the owned booking', async () => {
  const alert = alertSpy();
  const complete = jest
    .fn()
    .mockRejectedValue(
      new EdgeFunctionError(409, { error: 'invalid_status_transition' }),
    );
  const { api, event } = await openTravelBooking(undefined, complete);
  await fireEvent.press(
    screen.getByRole('button', { name: 'Mark job complete' }),
  );
  const confirm = alert.mock.lastCall?.[2]?.[1]?.onPress;

  api.readBookingDetail.mockResolvedValue({
    ...bookingDetail,
    status: 'completed',
  });
  await act(async () => event('changed'));
  await screen.findByText('Completed');
  await act(async () => confirm?.());
  await screen.findByText('This booking has already been completed.');
  expect(complete).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Waiting for customer response')).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Mark job complete' }),
  ).toBeNull();
});

test('a failed submission leaves the authoritative status and allows another attempt', async () => {
  const alert = alertSpy();
  const complete = jest.fn().mockRejectedValue(new Error('Unavailable'));
  await openTravelBooking(undefined, complete);
  const action = { name: 'Mark job complete' };
  await fireEvent.press(screen.getByRole('button', action));
  await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.());
  await screen.findByText(
    'Could not confirm completion. Check the booking status before trying again.',
  );
  expect(screen.getByText('Confirmed')).toBeTruthy();
  expect(screen.queryByText('Completed by barber')).toBeNull();
  expect(screen.getByRole('button', action)).toBeEnabled();
});

test('foreground ETA needs permission, a fresh permit and a successful route', async () => {
  const permission = jest.mocked(Location.requestForegroundPermissionsAsync);
  const currentPermission = jest.mocked(Location.getForegroundPermissionsAsync);
  const gps = jest.mocked(Location.getCurrentPositionAsync);
  const granted = { granted: true } as Location.LocationPermissionResponse;
  const denied = { ...granted, granted: false };
  currentPermission.mockResolvedValue(granted);
  gps.mockResolvedValue({
    coords: { latitude: -33.8687, longitude: 151.206 },
  } as Location.LocationObject);
  const samplePermit = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const unavailable = {
    bookingId,
    etaMinutes: null,
    etaUpdatedAt: null,
    etaExpiresAt: null,
    sharing: false,
  } as const;
  const eta = jest.fn<
    ReturnType<BarberBookingsApi['eta']>,
    Parameters<BarberBookingsApi['eta']>
  >();
  eta.mockImplementation(async (input) => {
    if (input.action === 'start')
      return { ...unavailable, sharing: true, samplePermit };
    if (input.action === 'sample')
      return {
        bookingId,
        etaMinutes: 3,
        etaUpdatedAt: new Date().toISOString(),
        etaExpiresAt: new Date(Date.now() + 180000).toISOString(),
      };
    return unavailable;
  });
  const { api, event, initial } = await openTravelBooking(eta);
  api.readBookingDetail.mockResolvedValue({
    ...initial,
    status: 'on_the_way',
    actions: ['mark_arrived'],
  });
  await act(async () => event('changed'));
  const shareButton = () => screen.getByRole('button', { name: 'Share ETA' });
  await waitFor(() => expect(shareButton()).toBeEnabled());
  expect(permission).not.toHaveBeenCalled();
  expect(gps).not.toHaveBeenCalled();

  permission.mockResolvedValueOnce(denied);
  await fireEvent.press(shareButton());
  expect(
    await screen.findByText(/Location permission is needed/),
  ).toBeVisible();
  expect(gps).not.toHaveBeenCalled();
  expect(eta.mock.calls.map(([input]) => input.action)).toEqual(['prepare']);
  expect(screen.getByRole('button', { name: 'I’ve arrived' })).toBeVisible();

  permission.mockResolvedValueOnce(granted);
  await fireEvent.press(shareButton());
  expect(await screen.findByText('3 min')).toBeVisible();
  expect(screen.getByText('Google Maps')).toBeVisible();
  expect(eta.mock.calls.map(([input]) => input.action)).toEqual([
    'prepare',
    'start',
    'sample',
  ]);
  expect(eta.mock.calls.at(-1)?.[0]).toEqual({
    bookingId,
    action: 'sample',
    samplePermit,
    lat: -33.8687,
    lng: 151.206,
  });
  expect(gps).toHaveBeenCalledTimes(1);
  await act(async () => event('eta-due'));
  expect(await screen.findByText('ETA unavailable.')).toBeVisible();
  expect(screen.queryByText('3 min')).toBeNull();
  expect(gps).toHaveBeenCalledTimes(1);

  await act(async () => focusManager.setFocused(false));
  await waitFor(() => expect(eta.mock.calls.at(-1)?.[0].action).toBe('pause'));
  expect(screen.queryByRole('button', { name: 'Share ETA' })).toBeNull();
});

test('travel actions wait for server results, reconcile a failure, and report arrival', async () => {
  const { api, travel, initial } = await openTravelBooking();
  const departureLabel = 'I’m on my way';
  const arrivalLabel = 'I’ve arrived';
  let rejectDeparture!: (error: Error) => void;
  travel.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectDeparture = reject;
      }),
  );
  expect(screen.queryByRole('button', { name: arrivalLabel })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: departureLabel }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: departureLabel })).toBeDisabled(),
  );
  await act(async () => rejectDeparture(new Error('Synthetic failure')));
  expect(
    await screen.findByText(/Could not confirm the update/),
  ).toBeOnTheScreen();
  expect(screen.queryByText(/ETA unavailable/)).toBeNull();

  travel.mockImplementationOnce(async () => {
    api.readBookingDetail.mockResolvedValue({
      ...initial,
      status: 'on_the_way',
      actions: ['mark_arrived'],
    });
    return {
      bookingId,
      status: 'on_the_way',
      etaMinutes: null,
      etaUnavailable: true,
    };
  });
  await fireEvent.press(
    await screen.findByRole('button', { name: departureLabel }),
  );
  expect(travel).toHaveBeenLastCalledWith('mark_on_the_way', bookingId);
  expect(
    await screen.findByText(
      /ETA unavailable\. Your customer can see that you’re on the way/,
    ),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: departureLabel })).toBeNull();

  travel.mockImplementationOnce(async () => {
    api.readBookingDetail.mockResolvedValue({
      ...initial,
      status: 'arrived',
      actions: [],
    });
    return { bookingId, status: 'arrived' };
  });
  await fireEvent.press(
    await screen.findByRole('button', { name: arrivalLabel }),
  );
  expect(travel).toHaveBeenLastCalledWith('mark_arrived', bookingId);
  expect(
    await screen.findByText(/Your customer can see that you’ve arrived/),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: arrivalLabel })).toBeNull();
});

test('directions use the freshly authorized street destination alone and stop after redaction', async () => {
  const { api, event, initial } = await openTravelBooking();
  const openURL = jest.mocked(Linking.openURL);
  openURL.mockClear();
  api.readBookingDetail.mockResolvedValueOnce({
    ...initial,
    client: {
      ...privateClient,
      address: { ...privateClient.address, line1: '20 Example Street' },
    },
  });
  await fireEvent.press(screen.getByRole('button', { name: 'Directions' }));
  await waitFor(() =>
    expect(openURL).toHaveBeenCalledWith(
      'https://www.google.com/maps/dir/?api=1&destination=20%20Example%20Street%2C%20Carlton%20VIC%203053%2C%20Australia',
    ),
  );
  api.readBookingDetail.mockResolvedValue({
    ...bookingDetail,
    status: 'cancelled',
  });
  await fireEvent.press(
    await screen.findByRole('button', { name: 'Directions' }),
  );
  expect(
    await screen.findByText(/Could not open directions/),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Directions' })).toBeNull();
  expect(openURL).toHaveBeenCalledTimes(1);
  await act(async () => event('unavailable'));
  expect(screen.queryByRole('button', { name: 'I’m on my way' })).toBeNull();
});

test('paid status alone does not make the travel action eligible', async () => {
  const { api, event, initial, travel } = await openTravelBooking();
  api.readBookingDetail.mockResolvedValue({ ...initial, actions: [] });
  await act(async () => event('changed'));
  expect(
    await screen.findByRole('button', { name: 'Directions' }),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'I’m on my way' })).toBeNull();
  expect(travel).not.toHaveBeenCalled();
});

test('removes contact details while rechecking a remote booking change', async () => {
  const api = mockApi();
  let event!: (value: BookingRefresh) => void;
  let resolve!: (value: typeof bookingDetail) => void;
  const closed = jest.fn();
  const watch: BarberBookingsApi['watch'] = (_id, notify) => {
    event = notify;
    return closed;
  };
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  api.readBookingDetail
    .mockResolvedValueOnce({
      ...bookingDetail,
      status: 'paid_confirmed',
      client: privateClient,
    })
    .mockImplementationOnce(
      () =>
        new Promise((finish) => {
          resolve = finish;
        }),
    );
  await render(
    <QueryClientProvider client={cache}>
      <BarberBookingStatusScreen
        read={api.readBookingDetail}
        watch={watch}
        bookingId={bookingId}
        userId={userId}
        focused
        onInbox={jest.fn()}
      />
    </QueryClientProvider>,
  );
  expect(api.readBookingDetail).not.toHaveBeenCalled();
  await act(async () => event('connected'));
  expect(await screen.findByText('2, 10 Example Street')).toBeOnTheScreen();
  expect(screen.getByText('Use the synthetic side entry.')).toBeOnTheScreen();
  expect(screen.getByText('+61400000000')).toBeOnTheScreen();
  await act(async () => event('changed'));
  expect(screen.queryByText('2, 10 Example Street')).toBeNull();
  expect(screen.queryByText('+61400000000')).toBeNull();
  await act(async () => resolve({ ...bookingDetail, status: 'completed' }));
  expect(await screen.findByText('Completed')).toBeOnTheScreen();
  expect(screen.queryByText('Use the synthetic side entry.')).toBeNull();
});

test('uses a redacted read on connection loss and removes the private view when backgrounded', async () => {
  const api = mockApi();
  let event!: (value: BookingRefresh) => void;
  const closed = jest.fn();
  const watch: BarberBookingsApi['watch'] = (_id, notify) => {
    event = notify;
    return closed;
  };
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  api.readBookingDetail
    .mockResolvedValueOnce({
      ...bookingDetail,
      status: 'paid_confirmed',
      client: privateClient,
    })
    .mockResolvedValueOnce({ ...bookingDetail, status: 'paid_confirmed' })
    .mockResolvedValueOnce({
      ...bookingDetail,
      status: 'paid_confirmed',
      client: privateClient,
    });
  await render(
    <QueryClientProvider client={cache}>
      <BarberBookingStatusScreen
        read={api.readBookingDetail}
        watch={watch}
        bookingId={bookingId}
        userId={userId}
        focused
        onInbox={jest.fn()}
      />
    </QueryClientProvider>,
  );
  await act(async () => event('connected'));
  expect(await screen.findByText('+61400000000')).toBeOnTheScreen();
  await act(async () => event('unavailable'));
  expect(screen.queryByText('+61400000000')).toBeNull();
  expect(
    await screen.findByText('Customer details need a live connection.'),
  ).toBeOnTheScreen();
  expect(api.readBookingDetail).toHaveBeenNthCalledWith(
    2,
    bookingId,
    expect.any(AbortSignal),
    false,
  );
  await act(async () => event('connected'));
  expect(await screen.findByText('+61400000000')).toBeOnTheScreen();
  await act(async () => focusManager.setFocused(false));
  expect(screen.queryByText('+61400000000')).toBeNull();
  expect(closed).toHaveBeenCalledTimes(1);
  await act(async () => focusManager.setFocused(true));
  expect(screen.queryByText('+61400000000')).toBeNull();
});
