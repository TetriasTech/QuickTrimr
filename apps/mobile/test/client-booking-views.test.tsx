import {
  BOOKING_STATUS,
  clientDisputeDescriptionLength,
  toIntegerCents,
} from '@quicktrimr/shared';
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
import { Alert } from 'react-native';

import { clientBookingNextStep } from '../src/features/client-bookings/booking-presentation';
import { ClientBookingDetailScreen } from '../src/features/client-bookings/client-booking-detail-screen';
import { ClientBookingsScreen } from '../src/features/client-bookings/client-bookings-screen';
import { ClientReviewScreen } from '../src/features/client-bookings/client-review-screen';
import { ReportIssueScreen } from '../src/features/client-bookings/report-issue-screen';
import { EdgeFunctionError } from '../src/lib/api/invoke-edge-function';

import type {
  ClientBookingsApi,
  ClientEtaEvent,
} from '../src/features/client-bookings/client-bookings-api';
import type { ClientBookingDetail } from '@quicktrimr/validation';
import type { ReactNode } from 'react';

jest.mock('@expo/ui', () => {
  const native =
    jest.requireActual<typeof import('react-native')>('react-native');
  const Picker = Object.assign(
    (props: Record<string, unknown>) => <native.View {...props} />,
    { Item: () => null },
  );
  return { Host: native.View, Picker };
});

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
  servicePriceCents: toIntegerCents(4503),
  currency: 'AUD',
} as const;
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

const disputeId = '981e50b7-1554-4c3a-8d8a-0635a5c8ffca';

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
    complete: jest.fn<
      ReturnType<ClientBookingsApi['complete']>,
      Parameters<ClientBookingsApi['complete']>
    >(),
    reviewPublication: jest
      .fn<
        ReturnType<ClientBookingsApi['reviewPublication']>,
        Parameters<ClientBookingsApi['reviewPublication']>
      >()
      .mockResolvedValue(false),
    setReviewPublication: jest
      .fn<
        ReturnType<ClientBookingsApi['setReviewPublication']>,
        Parameters<ClientBookingsApi['setReviewPublication']>
      >()
      .mockResolvedValue(true),
    createReview: jest.fn<
      ReturnType<ClientBookingsApi['createReview']>,
      Parameters<ClientBookingsApi['createReview']>
    >(),
    openDispute: jest
      .fn<
        ReturnType<ClientBookingsApi['openDispute']>,
        Parameters<ClientBookingsApi['openDispute']>
      >()
      .mockResolvedValue({ id: disputeId, status: 'open' }),
    latestDispute: jest
      .fn<
        ReturnType<ClientBookingsApi['latestDispute']>,
        Parameters<ClientBookingsApi['latestDispute']>
      >()
      .mockResolvedValue(null),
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

const responseDeadline = '2026-12-01T06:03:00Z';
const responseBooking: ClientBookingDetail = {
  ...booking,
  status: 'completed_by_barber',
  actions: ['report_issue', 'confirm_complete'],
  completion: { serverNow: instant, clientRespondBy: responseDeadline },
};
const closedBooking: ClientBookingDetail = {
  ...responseBooking,
  actions: [],
  completion: {
    serverNow: responseDeadline,
    clientRespondBy: responseDeadline,
  },
};

async function openCompletionBooking(detail: ClientBookingDetail) {
  const api = makeApi();
  api.detail.mockResolvedValue(detail);
  const report = jest.fn();
  await render(
    <ClientBookingDetailScreen
      api={api}
      cancellationApi={cancellationApi}
      userId={userId}
      bookingId={bookingId}
      focused
      onReportIssue={report}
    />,
    { wrapper: wrapper() },
  );
  return { api, report };
}

test.each(['completed_by_barber', 'completion_prompt_sent'] as const)(
  'shows the response countdown, no-response outcome and booking-specific report route for %s',
  async (status) => {
    const { api, report } = await openCompletionBooking({
      ...responseBooking,
      status,
    });
    await screen.findByText('Confirm your service');
    expect(screen.getByText('02:00')).toBeTruthy();
    expect(screen.getByText(/due to complete automatically/)).toBeTruthy();
    expect(screen.getByText(/QuickTrimr balance/)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Confirm completion' }),
    ).toBeEnabled();
    await fireEvent.press(
      screen.getByRole('button', { name: 'Report an issue' }),
    );
    expect(report).toHaveBeenCalledWith(bookingId);
    expect(api.complete).not.toHaveBeenCalled();
  },
);

test('completing first explains the skipped window and submits only after confirmation', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    const { api } = await openCompletionBooking({
      ...booking,
      actions: ['confirm_complete'],
    });
    const button = await screen.findByRole('button', { name: 'Mark complete' });
    expect(screen.getByText(/skips the response window/)).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Report an issue' }),
    ).toBeNull();
    await fireEvent.press(button);
    expect(alert.mock.lastCall?.[0]).toBe('Finish this booking now?');
    expect(alert.mock.lastCall?.[1]).toContain('skips the response window');
    expect(api.complete).not.toHaveBeenCalled();
    await act(async () => alert.mock.lastCall?.[2]?.[0]?.onPress?.());
    expect(api.complete).not.toHaveBeenCalled();

    await fireEvent.press(
      screen.getByRole('button', { name: 'Mark complete' }),
    );
    api.complete.mockImplementation(async () => {
      api.detail.mockResolvedValue({
        ...booking,
        status: 'completed',
        actions: [],
      });
      return {
        bookingId,
        status: 'completed',
        earningStatus: 'available',
        completedBy: 'client',
      };
    });
    const confirm = alert.mock.lastCall?.[2]?.[1]?.onPress;
    await act(async () => {
      confirm?.();
      confirm?.();
    });
    await screen.findByText('Completed');
    expect(api.complete).toHaveBeenCalledTimes(1);
    expect(api.complete).toHaveBeenCalledWith(bookingId);
  } finally {
    alert.mockRestore();
  }
});

test('the countdown elapses during confirmation and refreshes without offering a late response', async () => {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'queueMicrotask'] });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    const { api, report } = await openCompletionBooking(responseBooking);
    const action = await screen.findByRole('button', {
      name: 'Confirm completion',
    });
    await fireEvent.press(action);
    expect(alert.mock.lastCall?.[0]).toBe('Confirm your service is complete?');
    const confirm = alert.mock.lastCall?.[2]?.[1]?.onPress;
    api.detail.mockResolvedValue(closedBooking);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByText('01:00')).toBeTruthy();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    await screen.findByText('The response window has closed.');
    expect(api.detail).toHaveBeenCalledTimes(2);
    await act(async () => confirm?.());
    expect(
      screen.queryByRole('button', { name: 'Confirm completion' }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Report an issue' }),
    ).toBeNull();
    expect(api.complete).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  } finally {
    alert.mockRestore();
    jest.useRealTimers();
  }
});

test('a server-side deadline conflict refreshes and shows the closed window', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    const { api } = await openCompletionBooking(responseBooking);
    const confirm = await screen.findByRole('button', {
      name: 'Confirm completion',
    });
    api.complete.mockImplementation(async () => {
      api.detail.mockResolvedValue(closedBooking);
      throw new EdgeFunctionError(409, { error: 'response_window_closed' });
    });
    await fireEvent.press(confirm);
    await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.());
    await screen.findByText('The response window has closed.');
    expect(api.complete).toHaveBeenCalledWith(bookingId);
    expect(api.detail).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Completed')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Report an issue' }),
    ).toBeNull();
  } finally {
    alert.mockRestore();
  }
});

test('an in-flight confirmation is disabled and a failed request preserves the booking', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    const { api } = await openCompletionBooking(responseBooking);
    const action = await screen.findByRole('button', {
      name: 'Confirm completion',
    });
    let reject!: (reason: Error) => void;
    api.complete.mockImplementation(
      () =>
        new Promise((_resolve, rejectPromise) => {
          reject = rejectPromise;
        }),
    );
    await fireEvent.press(action);
    await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.());
    expect(
      await screen.findByRole('button', { name: 'Confirming…' }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Report an issue' }),
    ).toBeDisabled();
    expect(screen.queryByText('Completed')).toBeNull();
    await act(async () => reject(new Error('Unavailable')));
    await screen.findByText(/Could not confirm completion/);
    expect(screen.getByText('Completed by barber')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Confirm completion' }),
    ).toBeEnabled();
  } finally {
    alert.mockRestore();
  }
});

test.each([
  [closedBooking, 'The response window has closed.'],
  [booking, 'This booking is unavailable for issue reporting.'],
  [null, 'This booking is unavailable.'],
] as const)(
  'a directly opened report route verifies the booking before showing its state',
  async (detail, message) => {
    const api = makeApi();
    api.detail.mockResolvedValue(detail);
    const back = jest.fn();
    const bookings = jest.fn();
    await render(
      <ReportIssueScreen
        api={api}
        userId={userId}
        bookingId={bookingId}
        focused
        onBack={back}
        onBookings={bookings}
      />,
      { wrapper: wrapper() },
    );
    await screen.findByText(message);
    expect(api.detail).toHaveBeenCalledWith(bookingId, expect.any(AbortSignal));
    await fireEvent.press(
      screen.getByRole('button', {
        name: detail ? 'Back to booking' : 'Back to bookings',
      }),
    );
    expect(detail ? back : bookings).toHaveBeenCalledTimes(1);
    expect(api.complete).not.toHaveBeenCalled();
  },
);

async function openReportScreen(api = makeApi(), detail = responseBooking) {
  api.detail.mockResolvedValue(detail);
  await render(
    <ReportIssueScreen
      {...{ api, userId, bookingId }}
      focused
      onBack={jest.fn()}
      onBookings={jest.fn()}
    />,
    { wrapper: wrapper() },
  );
  return api;
}

async function fillReport(
  description: string,
  reason = 'service_not_provided',
) {
  await screen.findByText('Tell us what happened');
  await fireEvent(screen.getByTestId('dispute-reason'), 'valueChange', reason);
  await fireEvent.changeText(screen.getByLabelText('Description'), description);
}

test('checks both required fields and the inclusive trimmed description length', async () => {
  const api = await openReportScreen();
  const submit = await screen.findByRole('button', { name: 'Submit report' });
  await fireEvent.press(submit);
  expect(screen.getByText('Choose a reason for your report.')).toBeTruthy();
  expect(screen.getByText('Describe what happened.')).toBeTruthy();

  const tooLong = 'x'.repeat(clientDisputeDescriptionLength.max + 1);
  await fillReport(tooLong);
  await fireEvent.press(submit);
  expect(screen.getByText('Use 1,000 characters or fewer.')).toBeTruthy();
  expect(api.openDispute).not.toHaveBeenCalled();

  const atLimit = 'x'.repeat(clientDisputeDescriptionLength.max);
  await fillReport(' ' + atLimit + ' ');
  await fireEvent.press(submit);
  await screen.findByText('Report submitted');
  expect(api.openDispute).toHaveBeenCalledWith({
    bookingId,
    reasonCategory: 'service_not_provided',
    description: atLimit,
  });
});

test('sends one request for a double tap and reads the successful receipt', async () => {
  const api = await openReportScreen();
  const request = Promise.withResolvers<{ id: string; status: 'open' }>();
  api.openDispute.mockReturnValueOnce(request.promise);
  await fillReport('   The service did not take place.  ');
  const submit = screen.getByRole('button', { name: 'Submit report' });
  expect(
    screen.getByText(
      /mark the booking as disputed and hold the barber’s earning while an admin reviews/,
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/refund|guarantee|business days/i)).toBeNull();
  await act(async () => {
    await fireEvent.press(submit);
    await fireEvent.press(submit);
  });
  expect(screen.getByRole('button', { name: 'Submitting…' })).toBeDisabled();
  expect(api.openDispute).toHaveBeenCalledTimes(1);
  expect(api.openDispute).toHaveBeenCalledWith({
    bookingId,
    reasonCategory: 'service_not_provided',
    description: 'The service did not take place.',
  });
  await act(async () => request.resolve({ id: disputeId, status: 'open' }));
  await screen.findByText('Report submitted');
  expect(screen.getByText(disputeId)).toBeTruthy();
  expect(screen.getByText('Open')).toBeTruthy();
  expect(api.latestDispute).not.toHaveBeenCalled();
});

test('shows the existing owned receipt after a duplicate error, and retries only the read', async () => {
  const api = await openReportScreen();
  api.openDispute.mockRejectedValueOnce(
    new EdgeFunctionError(409, { error: 'dispute_already_open' }),
  );
  api.latestDispute
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce({ id: disputeId, status: 'under_review' });
  await fillReport('The service did not take place.');
  await fireEvent.press(screen.getByRole('button', { name: 'Submit report' }));
  await screen.findByText('Could not load the existing dispute.');
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Dispute details')).toBeTruthy();
  expect(screen.getByText(disputeId)).toBeTruthy();
  expect(screen.getByText('Under review')).toBeTruthy();
  expect(screen.queryByText('Report submitted')).toBeNull();
  expect(api.openDispute).toHaveBeenCalledTimes(1);
  expect(api.latestDispute).toHaveBeenCalledWith(
    bookingId,
    expect.any(AbortSignal),
  );
});

test('failed submission leaves the draft and lets the client retry', async () => {
  const api = await openReportScreen();
  api.openDispute.mockRejectedValueOnce(new Error('Unavailable'));
  const text = 'The booking was missed.';
  await fillReport(text);
  await fireEvent.press(screen.getByRole('button', { name: 'Submit report' }));
  await screen.findByText(/Your description is still here/);
  expect(screen.getByLabelText('Description')).toHaveProp('value', text);
  await fireEvent.press(screen.getByRole('button', { name: 'Submit report' }));
  await screen.findByText('Report submitted');
  expect(api.openDispute).toHaveBeenCalledTimes(2);
});

test('server cutoff while sending replaces the form with the closed state', async () => {
  const api = await openReportScreen();
  api.openDispute.mockRejectedValueOnce(
    new EdgeFunctionError(409, { error: 'dispute_window_closed' }),
  );
  await fillReport('The service did not take place.');
  await fireEvent.press(screen.getByRole('button', { name: 'Submit report' }));
  await screen.findByText('The response window has closed.');
  expect(screen.queryByRole('button', { name: 'Submit report' })).toBeNull();
  expect(api.latestDispute).not.toHaveBeenCalled();
});

test('View dispute on an owned disputed booking leads back to the existing receipt', async () => {
  const api = makeApi();
  const disputed = { ...booking, status: 'disputed', actions: [] } as const;
  api.detail.mockResolvedValue({ ...disputed, actions: [] });
  const onReportIssue = jest.fn();
  const view = await render(
    <ClientBookingDetailScreen
      {...{ api, cancellationApi, bookingId, userId, onReportIssue }}
      focused
    />,
    { wrapper: wrapper() },
  );
  await fireEvent.press(
    await screen.findByRole('button', { name: 'View dispute' }),
  );
  expect(onReportIssue).toHaveBeenCalledWith(bookingId);
  await view.unmount();
  api.latestDispute.mockResolvedValue({
    id: disputeId,
    status: 'under_review',
  });
  await openReportScreen(api, { ...disputed, actions: [] });
  expect(await screen.findByText(disputeId)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Submit report' })).toBeNull();
  expect(api.openDispute).not.toHaveBeenCalled();
});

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
    await screen.findByRole('button', { name: /^View request,/ }),
  );
  expect(onOpen).toHaveBeenCalledWith(
    expect.objectContaining({ id: requestId, kind: 'request' }),
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Load more' }));
  await fireEvent.press(
    await screen.findByRole('button', { name: /^View booking,/ }),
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

test('groups booking pages by the timestamp used to order each segment', async () => {
  const api = makeApi();
  const at = (dayOffset: number) => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + dayOffset);
    return d.toISOString();
  };
  api.list.mockImplementation(async (segment, after) => {
    if (segment === 'active')
      return after
        ? { items: [{ ...summary, statusChangedAt: at(0) }], nextCursor: null }
        : {
            items: [{ ...active.items[0]!, statusChangedAt: at(0) }],
            nextCursor: cursor,
          };
    return {
      items: [{ ...summary, scheduledFor: at(1), statusChangedAt: at(-1) }],
      nextCursor: null,
    };
  });
  await render(
    <ClientBookingsScreen
      api={api}
      userId={userId}
      focused
      onOpen={jest.fn()}
    />,
    { wrapper: wrapper() },
  );
  expect(
    await screen.findByRole('header', { name: 'Today' }),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Load more' }));
  expect(
    await screen.findByRole('button', { name: /^View booking,/ }),
  ).toBeOnTheScreen();
  expect(screen.getAllByRole('header', { name: 'Today' })).toHaveLength(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Upcoming' }));
  expect(
    await screen.findByRole('header', { name: 'Tomorrow' }),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Past' }));
  expect(
    await screen.findByRole('header', { name: 'Yesterday' }),
  ).toBeOnTheScreen();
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

const reviewDeadline = '2026-12-15T06:00:00Z';
const savedReviewId = '5406bbbb-0645-4cf8-8b30-53a58d54a192';
const reviewEligible: Awaited<ReturnType<ClientBookingsApi['detail']>> = {
  ...booking,
  status: 'completed',
  actions: [],
  review: { eligible: true, deadline: reviewDeadline, reviewId: null },
  reviewDeadlineAt: Number.MAX_SAFE_INTEGER,
  savedReview: null,
};

async function openReviewScreen(
  api = makeApi(),
  detail: Awaited<ReturnType<ClientBookingsApi['detail']>> = reviewEligible,
) {
  api.detail.mockResolvedValue(detail);
  const Provider = wrapper();
  const onBack = jest.fn();
  await render(
    <Provider>
      <ClientReviewScreen
        api={api}
        userId="client"
        bookingId={booking.id}
        focused
        onBack={onBack}
      />
    </Provider>,
  );
  return { api, onBack };
}

test('the booking list offers exactly the server-approved prompt and reopens submitted reviews', async () => {
  const api = makeApi();
  const onReview = jest.fn();
  const eligibleResolved = {
    ...reviewEligible,
    id: requestId,
    status: 'admin_resolved' as const,
  };
  const alreadyReviewed = {
    ...booking,
    status: 'completed' as const,
    review: {
      eligible: false,
      deadline: reviewDeadline,
      reviewId: savedReviewId,
    },
  };
  api.list.mockResolvedValue({
    items: [
      eligibleResolved,
      alreadyReviewed,
      {
        ...booking,
        id: savedReviewId,
        status: 'disputed',
        review: { eligible: false, deadline: null, reviewId: null },
      },
    ],
    nextCursor: null,
  });
  const Provider = wrapper();
  await render(
    <Provider>
      <ClientBookingsScreen
        api={api}
        focused
        userId="client"
        onOpen={jest.fn()}
        onReview={onReview}
      />
    </Provider>,
  );
  await fireEvent.press(await screen.findByText('Leave a review'));
  expect(onReview).toHaveBeenLastCalledWith(requestId);
  await fireEvent.press(screen.getByText('View review'));
  expect(onReview).toHaveBeenLastCalledWith(booking.id);
});

test('the detail prompt disappears at the presentation deadline for an admin-resolved booking', async () => {
  jest.useFakeTimers();
  try {
    const api = makeApi();
    api.detail.mockResolvedValue({
      ...reviewEligible,
      status: 'admin_resolved',
      reviewDeadlineAt: performance.now() + 10_000,
    });
    const Provider = wrapper();
    await render(
      <Provider>
        <ClientBookingDetailScreen
          api={api}
          cancellationApi={cancellationApi}
          userId="client"
          bookingId={booking.id}
          focused
          onReview={jest.fn()}
        />
      </Provider>,
    );
    expect(await screen.findByText('Leave a review')).toBeOnTheScreen();
    await act(async () => jest.advanceTimersByTime(10_000));
    expect(screen.queryByText('Leave a review')).not.toBeOnTheScreen();
  } finally {
    jest.useRealTimers();
  }
});

test('rating picker selects all ten values, supports accessibility increments and rejects over-limit text', async () => {
  const { api, onBack } = await openReviewScreen();
  await screen.findByText('How was your cut?');
  await fireEvent.press(screen.getByText('Submit review'));
  expect(screen.getByText('Choose a star rating.')).toBeOnTheScreen();
  for (let halfStars = 1; halfStars <= 10; halfStars++) {
    const value = halfStars / 2;
    await fireEvent.press(
      screen.getByTestId(`review-star-${value}`, {
        includeHiddenElements: true,
      }),
    );
    expect(screen.getByRole('adjustable').props.accessibilityValue.text).toBe(
      `${value} out of 5 stars`,
    );
  }
  await fireEvent(screen.getByRole('adjustable'), 'accessibilityAction', {
    nativeEvent: { actionName: 'decrement' },
  });
  expect(screen.getByRole('adjustable').props.accessibilityValue.text).toBe(
    '4.5 out of 5 stars',
  );
  await fireEvent.changeText(
    screen.getByPlaceholderText('Share what stood out'),
    '💈'.repeat(501),
  );
  await fireEvent.press(screen.getByText('Submit review'));
  expect(screen.getByText('501 / 500 characters')).toBeOnTheScreen();
  expect(screen.getByText('Use 500 characters or fewer.')).toBeOnTheScreen();
  expect(api.createReview).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Back to booking'));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('a pending double tap submits once and shows the saved half-star review', async () => {
  const api = makeApi();
  let finish!: (
    receipt: Awaited<ReturnType<ClientBookingsApi['createReview']>>,
  ) => void;
  api.createReview.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await openReviewScreen(api);
  await screen.findByText('Submit review');
  await fireEvent.press(
    screen.getByTestId('review-star-4.5', { includeHiddenElements: true }),
  );
  await fireEvent.changeText(
    screen.getByPlaceholderText('Share what stood out'),
    '  Great haircut.  ',
  );
  const submit = screen.getByRole('button', { name: 'Submit review' });
  await act(async () => {
    await fireEvent.press(submit);
    await fireEvent.press(submit);
  });
  expect(api.createReview).toHaveBeenCalledTimes(1);
  expect(api.createReview).toHaveBeenCalledWith({
    bookingId: booking.id,
    rating: 4.5,
    text: 'Great haircut.',
  });
  await act(async () =>
    finish({
      reviewId: savedReviewId,
      rating: 4.5,
      barberRating: 4.5,
      barberRatingCount: 1,
    }),
  );
  expect(await screen.findByText('Review submitted')).toBeOnTheScreen();
  expect(screen.getByText('Great haircut.')).toBeOnTheScreen();
});

test('duplicate submission refreshes and shows the original saved review', async () => {
  const api = makeApi();
  await openReviewScreen(api);
  await screen.findByText('Submit review');
  api.detail.mockResolvedValue({
    ...reviewEligible,
    review: {
      eligible: false,
      deadline: reviewDeadline,
      reviewId: savedReviewId,
    },
    savedReview: { id: savedReviewId, rating: 0.5, text: 'Original review' },
  });
  api.createReview.mockRejectedValue(
    new EdgeFunctionError(409, { error: 'review_already_exists' }),
  );
  await fireEvent.press(
    screen.getByTestId('review-star-5', { includeHiddenElements: true }),
  );
  await fireEvent.press(screen.getByText('Submit review'));
  expect(await screen.findByText('Your review')).toBeOnTheScreen();
  expect(screen.getByText('Original review')).toBeOnTheScreen();
  expect(screen.getByText('0.5 out of 5 stars')).toBeOnTheScreen();
});

test.each([
  ['review_window_closed', 'The review window has closed.', reviewDeadline],
  ['booking_not_reviewable', 'This booking is unavailable for reviews.', null],
])(
  'a stale form handles %s and refreshes the booking',
  async (error, message, deadline) => {
    const api = makeApi();
    await openReviewScreen(api);
    await screen.findByText('Submit review');
    api.detail.mockResolvedValue({
      ...booking,
      review: { eligible: false, deadline, reviewId: null },
    });
    api.createReview.mockRejectedValue(new EdgeFunctionError(409, { error }));
    await fireEvent.press(
      screen.getByTestId('review-star-3.5', { includeHiddenElements: true }),
    );
    await fireEvent.press(screen.getByText('Submit review'));
    expect(await screen.findByText(message)).toBeOnTheScreen();
    expect(screen.queryByText('Submit review')).not.toBeOnTheScreen();
    expect(api.detail.mock.calls.length).toBeGreaterThan(1);
  },
);

test('review read failure retries and a failed submission preserves the draft', async () => {
  const api = makeApi();
  api.detail.mockRejectedValueOnce(new Error('offline'));
  api.createReview
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({
      reviewId: savedReviewId,
      rating: 2.5,
      barberRating: 2.5,
      barberRatingCount: 1,
    });
  await openReviewScreen(api);
  expect(
    await screen.findByText('Could not check this booking.'),
  ).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Try again'));
  await screen.findByText('Submit review');
  await fireEvent.press(
    screen.getByTestId('review-star-2.5', { includeHiddenElements: true }),
  );
  await fireEvent.changeText(
    screen.getByPlaceholderText('Share what stood out'),
    'Draft comment',
  );
  await fireEvent.press(screen.getByText('Submit review'));
  expect(
    await screen.findByText(/Your rating and comment are still here/),
  ).toBeOnTheScreen();
  expect(screen.getByDisplayValue('Draft comment')).toBeOnTheScreen();
  expect(screen.getByText('2.5 out of 5 stars')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Submit review'));
  expect(await screen.findByText('Review submitted')).toBeOnTheScreen();
});
