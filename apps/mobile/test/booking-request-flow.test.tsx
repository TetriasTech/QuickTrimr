import {
  bookingRequestReviewSchema,
  cancelBookingReceiptSchema,
  clientCancellationPreviewSchema,
  createBookingRequestResponseSchema,
} from '@quicktrimr/validation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react-native';
import { Alert } from 'react-native';

import { BookingRequestReviewScreen } from '../src/features/booking-requests/review-screen';
import { BookingRequestStatusScreen } from '../src/features/booking-requests/status-screen';
import { EdgeFunctionError } from '../src/lib/api/invoke-edge-function';

import type {
  BookingRequestApi,
  ClientCancellationApi,
} from '../src/features/booking-requests/booking-request-api';
import type { ComponentProps, ReactNode } from 'react';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const now = '2026-11-22T00:00:00Z';
const later = '2026-11-23T10:00:00Z';
const end = '2026-11-22T00:00:02Z';
const quote = bookingRequestReviewSchema.parse({
  barberName: 'QA Barber',
  serviceName: 'Skin Fade',
  priceCents: 4503,
  address: {
    id,
    label: 'Demo',
    line1: '1 Synthetic Road',
    unit: '',
    suburb: 'Demo',
    state: 'VIC',
    postcode: '3000',
    accessNotes: '',
    archivedAt: null,
    createdAt: now,
  },
  cancellation: { refundPct: 50, lateWindowHours: null },
  scheduledIssue: null,
  reviewToken: 'a'.repeat(64),
});
const submitted = createBookingRequestResponseSchema.parse({
  id,
  bookingType: 'available_now',
  status: 'pending',
  servicePriceCents: 4503,
  commissionPct: 20,
  grossCents: 4503,
  commissionCents: 900,
  barberNetCents: 3603,
  createdAt: now,
  expiresAt: end,
});

function apiMock() {
  return {
    review: jest
      .fn<
        ReturnType<BookingRequestApi['review']>,
        Parameters<BookingRequestApi['review']>
      >()
      .mockResolvedValue(quote),
    submit: jest
      .fn<
        ReturnType<BookingRequestApi['submit']>,
        Parameters<BookingRequestApi['submit']>
      >()
      .mockResolvedValue(submitted),
    status: jest
      .fn<
        ReturnType<BookingRequestApi['status']>,
        Parameters<BookingRequestApi['status']>
      >()
      .mockResolvedValue({
        id,
        bookingType: 'available_now',
        status: 'pending',
        expiresAt: end,
        serverNow: now,
      }),
  };
}

function reviewProps(
  api = apiMock(),
): ComponentProps<typeof BookingRequestReviewScreen> {
  return {
    userId: id,
    api,
    input: {
      bookingType: 'available_now',
      barberId: id,
      serviceCategoryId: id,
      clientAddressId: id,
    },
    onEdit: jest.fn(),
    onSent: jest.fn(),
    onExisting: jest.fn(),
  };
}

function wrap() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { gcTime: 0 },
    },
  });
  return function BookingRequestTestProvider({
    children,
  }: {
    children: ReactNode;
  }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}
afterEach(async () => {
  await cleanup();
  jest.useRealTimers();
});

test('review renders the current price, service, barber, own address, payment disclosure and edit limit', async () => {
  await render(<BookingRequestReviewScreen {...reviewProps()} />, {
    wrapper: wrap(),
  });
  expect(await screen.findByText('Skin Fade')).toBeOnTheScreen();
  expect(screen.getByText('with QA Barber')).toBeOnTheScreen();
  expect(screen.getByText(/45.03/)).toBeOnTheScreen();
  expect(screen.getByText(/1 Synthetic Road/)).toBeOnTheScreen();
  expect(screen.getByText(/places a temporary hold/)).toHaveTextContent(
    /collects payment after the barber accepts/,
  );
  expect(
    screen.getByText('You cannot edit a request after you send it.'),
  ).toBeOnTheScreen();
  expect(screen.getByText(/50% refund/)).toBeOnTheScreen();
  expect(screen.queryByText('Requested time')).toBeNull();
});

test('Scheduled quote shows requested time and current terms, and preserves input on an aged selection', async () => {
  const api = apiMock();
  const scheduled = {
    ...quote,
    cancellation: { refundPct: 75, lateWindowHours: 12 },
  };
  const p = reviewProps(api);
  p.input = { ...p.input, bookingType: 'scheduled', scheduledFor: later };
  const message =
    "Scheduled bookings need at least 6 hours' notice. Try Available Now for sooner.";
  api.review
    .mockResolvedValueOnce(scheduled)
    .mockResolvedValue({ ...scheduled, scheduledIssue: message });
  await render(<BookingRequestReviewScreen {...p} />, { wrapper: wrap() });
  expect(await screen.findByText('Requested time')).toBeOnTheScreen();
  expect(screen.getByText(/12 hours or less.*75% refund/)).toBeOnTheScreen();
  await fireEvent.press(
    screen.getByRole('button', { name: 'Continue to payment' }),
  );
  expect(await screen.findByText(message)).toBeOnTheScreen();
  expect(screen.getByText('Requested time')).toBeOnTheScreen();
  expect(api.submit).not.toHaveBeenCalled();
  expect(p.input.scheduledFor).toBe(later);
  await fireEvent.press(screen.getByRole('button', { name: 'Edit request' }));
  expect(p.onEdit).toHaveBeenCalledTimes(1);
});

test('concurrent taps send one request with the server comparison token', async () => {
  const api = apiMock();
  const p = reviewProps(api);
  let settle!: (r: typeof submitted) => void;
  api.submit.mockImplementation(
    () =>
      new Promise((resolve) => {
        settle = resolve;
      }),
  );
  await render(<BookingRequestReviewScreen {...p} />, { wrapper: wrap() });
  const button = await screen.findByRole('button', {
    name: 'Continue to payment',
  });
  await act(async () => {
    await fireEvent.press(button);
    await fireEvent.press(button);
  });
  expect(api.submit).toHaveBeenCalledTimes(1);
  expect(api.submit).toHaveBeenCalledWith({
    ...p.input,
    reviewToken: quote.reviewToken,
  });
  expect(button).toBeDisabled();
  await act(async () => settle(submitted));
  expect(p.onSent).toHaveBeenCalledWith(id);
});

test('changed price requires review again; backend Scheduled field error and failed network retry preserve the draft', async () => {
  const api = apiMock();
  const p = reviewProps(api);
  p.input = { ...p.input, bookingType: 'scheduled', scheduledFor: later };
  api.review
    .mockResolvedValueOnce(quote)
    .mockResolvedValue({ ...quote, reviewToken: 'b'.repeat(64) });
  api.submit.mockRejectedValueOnce(new Error('offline'));
  api.submit.mockRejectedValueOnce(
    new EdgeFunctionError(422, {
      error: 'validation_failed',
      fields: { scheduledFor: 'Choose a later requested time.' },
    }),
  );
  await render(<BookingRequestReviewScreen {...p} />, { wrapper: wrap() });
  await fireEvent.press(
    await screen.findByRole('button', { name: 'Continue to payment' }),
  );
  expect(await screen.findByText(/details changed/)).toBeOnTheScreen();
  expect(api.submit).not.toHaveBeenCalled();
  await fireEvent.press(
    screen.getByRole('button', { name: 'Continue to payment' }),
  );
  expect(await screen.findByText(/Could not send/)).toBeOnTheScreen();
  await fireEvent.press(
    screen.getByRole('button', { name: 'Continue to payment' }),
  );
  expect(
    await screen.findByText('Choose a later requested time.'),
  ).toBeOnTheScreen();
  expect(screen.getByText('Requested time')).toBeOnTheScreen();
  expect(api.submit).toHaveBeenCalledTimes(2);
});

test('Available Now conflict points to the existing request', async () => {
  const api = apiMock();
  const p = reviewProps(api);
  api.submit.mockRejectedValue(
    new EdgeFunctionError(409, { error: 'active_request_exists' }),
  );
  await render(<BookingRequestReviewScreen {...p} />, { wrapper: wrap() });
  await fireEvent.press(
    await screen.findByRole('button', { name: 'Continue to payment' }),
  );
  expect(
    await screen.findByText(/already have an Available Now request/),
  ).toBeOnTheScreen();
  await fireEvent.press(
    screen.getByRole('button', { name: 'View existing request' }),
  );
  expect(p.onExisting).toHaveBeenCalledTimes(1);
});

test('countdown reaches zero, checks once and displays pending until the reopened screen reads a terminal response', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'setImmediate'] });
  const api = apiMock();
  const p = {
    api,
    userId: id,
    requestId: id,
    activeAvailableNow: false,
    focused: true,
    onDiscovery: jest.fn(),
    onResolvedId: jest.fn(),
  };
  const first = await render(<BookingRequestStatusScreen {...p} />, {
    wrapper: wrap(),
  });
  expect(await screen.findByText('0:02')).toBeOnTheScreen();
  await act(async () => {
    jest.advanceTimersByTime(2100);
  });
  expect(
    await screen.findByText(/response window has ended/),
  ).toBeOnTheScreen();
  await act(async () => {
    jest.advanceTimersByTime(10000);
  });
  expect(api.status).toHaveBeenCalledTimes(2);
  expect(api.submit).not.toHaveBeenCalled();
  expect(screen.getByText('Waiting for a reply')).toBeOnTheScreen();
  await first.unmount();
  api.status.mockResolvedValue({
    id,
    bookingType: 'available_now',
    status: 'expired',
    expiresAt: end,
    serverNow: end,
  });
  await render(<BookingRequestStatusScreen {...p} />, { wrapper: wrap() });
  expect(await screen.findByText('Request expired')).toBeOnTheScreen();
});

test.each([
  ['accepted', 'Back to discovery'],
  ['declined', 'Find another barber'],
  ['expired', 'Start a new search'],
  ['cancelled', 'Find a barber'],
] as const)('server status %s provides an action', async (status, action) => {
  const api = apiMock(),
    onDiscovery = jest.fn();
  api.status.mockResolvedValue({
    id,
    bookingType: 'scheduled',
    status,
    expiresAt: end,
    serverNow: now,
  });
  await render(
    <BookingRequestStatusScreen
      api={api}
      userId={id}
      requestId={id}
      activeAvailableNow={false}
      focused
      onDiscovery={onDiscovery}
      onResolvedId={jest.fn()}
    />,
    { wrapper: wrap() },
  );
  expect(await screen.findByText('Request ' + status)).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: action }));
  expect(onDiscovery).toHaveBeenCalledTimes(1);
});

test('review distinguishes loading, retryable errors and an unavailable service', async () => {
  const api = apiMock();
  let finish!: (value: typeof quote | null) => void;
  api.review.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const initial = await render(
    <BookingRequestReviewScreen {...reviewProps(api)} />,
    { wrapper: wrap() },
  );
  expect(screen.getByText('Loading your request…')).toBeOnTheScreen();
  expect(screen.queryByText('This service is no longer available.')).toBeNull();
  await act(async () => finish(null));
  expect(
    await screen.findByText('This service is no longer available.'),
  ).toBeOnTheScreen();
  await initial.unmount();
  api.review.mockRejectedValueOnce(new Error('offline'));
  await render(<BookingRequestReviewScreen {...reviewProps(api)} />, {
    wrapper: wrap(),
  });
  expect(
    await screen.findByText('Could not load your request details.'),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Skin Fade')).toBeOnTheScreen();
});

test.each([
  ['captured', 'Payment was received for this booking.'],
  [
    'capture_failed',
    'Payment could not be collected. Your booking is awaiting payment confirmation.',
  ],
] as const)(
  'shows the client notice after the server records %s',
  async (captureNotice, message) => {
    const api = apiMock();
    const accepted = {
      id,
      bookingType: 'scheduled',
      status: 'accepted',
      expiresAt: end,
      serverNow: now,
    } as const;
    api.status
      .mockResolvedValueOnce(accepted)
      .mockResolvedValue({ ...accepted, captureNotice });
    await render(
      <BookingRequestStatusScreen
        api={api}
        userId={id}
        requestId={id}
        activeAvailableNow={false}
        focused
        onDiscovery={jest.fn()}
        onResolvedId={jest.fn()}
      />,
      { wrapper: wrap() },
    );
    expect(await screen.findByText('Request accepted')).toBeOnTheScreen();
    expect(screen.queryByText(message)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Check status' }));
    expect(await screen.findByText(message)).toBeOnTheScreen();
    expect(api.submit).not.toHaveBeenCalled();
  },
);

const bookingId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
function cancellationMock() {
  return {
    preview: jest.fn<ReturnType<ClientCancellationApi['preview']>, [string]>(),
    cancelRequest: jest
      .fn<ReturnType<ClientCancellationApi['cancelRequest']>, [string]>()
      .mockResolvedValue({ requestId: id, status: 'cancelled' }),
    cancelBooking: jest.fn<
      ReturnType<ClientCancellationApi['cancelBooking']>,
      [string, string]
    >(),
  };
}
function statusProps(
  api: BookingRequestApi,
  cancellationApi: ClientCancellationApi,
) {
  return {
    api,
    cancellationApi,
    userId: id,
    requestId: id,
    activeAvailableNow: false,
    focused: true,
    onDiscovery: jest.fn(),
    onResolvedId: jest.fn(),
  };
}
const acceptedBooking = {
  id,
  bookingType: 'scheduled',
  status: 'accepted',
  expiresAt: later,
  serverNow: now,
  captureNotice: 'captured',
  booking: { id: bookingId, status: 'paid_confirmed' },
} as const;

test('pending request requires destructive confirmation and describes only a hold release', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    const api = apiMock();
    const cancellationApi = cancellationMock();
    await render(
      <BookingRequestStatusScreen {...statusProps(api, cancellationApi)} />,
      { wrapper: wrap() },
    );
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Cancel request' }),
    );
    expect(cancellationApi.cancelRequest).not.toHaveBeenCalled();
    expect(alert.mock.lastCall?.[1]).toContain(
      'Any card hold will be released',
    );
    expect(alert.mock.lastCall?.[1]).toContain(
      'Refund: A$0.00. Barber payment: A$0.00',
    );
    const buttons = alert.mock.lastCall?.[2];
    expect(buttons?.[1]?.style).toBe('destructive');
    api.status.mockResolvedValue({
      id,
      bookingType: 'available_now',
      status: 'cancelled',
      expiresAt: later,
      serverNow: now,
      holdReleased: true,
    });
    await act(async () => {
      buttons?.[1]?.onPress?.();
    });
    expect(cancellationApi.cancelRequest).toHaveBeenCalledWith(id);
    expect(
      await screen.findByText(
        'The card hold was released. No payment was collected.',
      ),
    ).toBeOnTheScreen();
  } finally {
    alert.mockRestore();
  }
});

test.each([
  {
    type: 'scheduled',
    hours: 13,
    pct: 75,
    rule: 'RULE-CANCEL-02',
    refund: 4503,
    barber: 0,
    shown: 'Full refund: A$45.03. Barber payment: A$0.00.',
  },
  {
    type: 'scheduled',
    hours: 12,
    pct: 75,
    rule: 'RULE-CANCEL-03',
    refund: 3378,
    barber: 1125,
    shown: 'Partial refund: A$33.78. Barber payment: A$11.25.',
  },
  {
    type: 'available_now',
    hours: null,
    pct: 50,
    rule: 'RULE-CANCEL-03',
    refund: 2252,
    barber: 2251,
    shown: 'Partial refund: A$22.52. Barber payment: A$22.51.',
  },
] as const)(
  'shows and confirms matching $type cancellation amounts',
  async ({ type, hours, pct, rule, refund, barber, shown }) => {
    const alert = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const api = apiMock();
      const cancellationApi = cancellationMock();
      api.status.mockResolvedValue(acceptedBooking);
      const at = Date.parse(now);
      const terms = clientCancellationPreviewSchema.parse({
        bookingId,
        bookingType: type,
        evaluatedAtMs: at,
        scheduledAtMs: hours === null ? null : at + hours * 3_600_000,
        lateCancellationHours: 12,
        refundPct: pct,
        capturedCents: 4503,
        reviewToken: 'b'.repeat(64),
      });
      const proof = cancelBookingReceiptSchema.parse({
        bookingId,
        status: 'cancelled',
        refundCents: refund,
        barberInconvenienceCents: barber,
        capturedCents: 4503,
        platformRetainedCents: 0,
        ruleApplied: rule,
        refundStatus: 'succeeded',
      });
      cancellationApi.preview.mockResolvedValue(terms);
      cancellationApi.cancelBooking.mockResolvedValue(proof);
      await render(
        <BookingRequestStatusScreen {...statusProps(api, cancellationApi)} />,
        { wrapper: wrap() },
      );
      await fireEvent.press(
        await screen.findByRole('button', { name: 'Cancel booking' }),
      );
      await screen.findByRole('button', {
        name: 'Cancel booking',
        disabled: true,
      });
      expect(alert.mock.lastCall?.[1]).toContain(shown);
      expect(cancellationApi.cancelBooking).not.toHaveBeenCalled();
      const expectedRefund = shown.match(/A\$[\d.]+/)?.[0]?.replace(/\.$/, '');
      api.status.mockResolvedValue({
        ...acceptedBooking,
        booking: { id: bookingId, status: 'cancelled', cancellation: proof },
      });
      await act(async () => {
        alert.mock.lastCall?.[2]?.[1]?.onPress?.();
      });
      expect(cancellationApi.cancelBooking).toHaveBeenCalledWith(
        bookingId,
        terms.reviewToken,
      );
      expect(
        await screen.findByText(`Refund issued: ${expectedRefund}.`),
      ).toBeOnTheScreen();
    } finally {
      alert.mockRestore();
    }
  },
);

test.each(['booking_not_cancellable', 'review_changed'] as const)(
  'refreshes after a cancellation conflict %s without showing a cancellation result',
  async (error) => {
    const alert = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    try {
      const api = apiMock(),
        cancellationApi = cancellationMock();
      api.status.mockResolvedValue(acceptedBooking);
      cancellationApi.preview.mockResolvedValue(
        clientCancellationPreviewSchema.parse({
          bookingId,
          bookingType: 'scheduled',
          evaluatedAtMs: Date.parse(now),
          scheduledAtMs: Date.parse(later),
          lateCancellationHours: 12,
          refundPct: 75,
          capturedCents: 4503,
          reviewToken: 'c'.repeat(64),
        }),
      );
      cancellationApi.cancelBooking.mockRejectedValue(
        new EdgeFunctionError(409, { error }),
      );
      await render(
        <BookingRequestStatusScreen {...statusProps(api, cancellationApi)} />,
        { wrapper: wrap() },
      );
      await fireEvent.press(
        await screen.findByRole('button', { name: 'Cancel booking' }),
      );
      await screen.findByRole('button', {
        name: 'Cancel booking',
        disabled: true,
      });
      await act(async () => {
        alert.mock.lastCall?.[2]?.[1]?.onPress?.();
      });
      expect(
        await screen.findByText(
          error === 'review_changed'
            ? /refund amount changed/
            : /can no longer be cancelled/,
        ),
      ).toBeOnTheScreen();
      expect(api.status.mock.calls.length).toBeGreaterThan(1);
      expect(screen.queryByText('Booking cancelled')).toBeNull();
    } finally {
      alert.mockRestore();
    }
  },
);

test('a pending refund can later require review while the booking stays cancelled', async () => {
  const api = apiMock(),
    cancellationApi = cancellationMock();
  const receipt = cancelBookingReceiptSchema.parse({
    bookingId,
    status: 'cancelled',
    refundCents: 3378,
    barberInconvenienceCents: 1125,
    capturedCents: 4503,
    platformRetainedCents: 0,
    ruleApplied: 'RULE-CANCEL-03',
    refundStatus: 'pending',
  });
  const snapshot = {
    ...acceptedBooking,
    booking: {
      id: bookingId,
      status: 'cancelled' as const,
      cancellation: receipt,
    },
  };
  api.status.mockResolvedValue(snapshot);
  await render(
    <BookingRequestStatusScreen {...statusProps(api, cancellationApi)} />,
    { wrapper: wrap() },
  );
  expect(
    await screen.findByText('Your A$33.78 refund is being processed.'),
  ).toBeOnTheScreen();
  api.status.mockResolvedValue({
    ...snapshot,
    booking: {
      ...snapshot.booking,
      cancellation: { ...receipt, refundStatus: 'failed' },
    },
  });
  await fireEvent.press(
    screen.getByRole('button', { name: 'Check refund status' }),
  );
  expect(
    await screen.findByText('Your A$33.78 refund needs review.'),
  ).toBeOnTheScreen();
  expect(screen.getByText('Booking cancelled')).toBeOnTheScreen();
});
