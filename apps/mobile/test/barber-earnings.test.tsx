import { EARNING_STATUS } from '@quicktrimr/shared';
import { getStatusPresentation } from '@quicktrimr/ui/presentation';
import { barberEarningsPageSchema } from '@quicktrimr/validation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';

import { BarberEarningsScreen } from '../src/features/barber-earnings/barber-earnings-screen';
import { EarningCard } from '../src/features/barber-earnings/earnings-cards';

import type { BarberEarningsApi } from '../src/features/barber-earnings/barber-earnings-api';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const bookingId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const createdAt = '2026-11-24T00:00:00Z';
const entry = {
  id,
  bookingId,
  createdAt,
  status: 'available',
  grossCents: 4503,
  commissionCents: 0,
  barberNetCents: 1125,
  inconvenience: true,
};
const payout = {
  id,
  batchId: bookingId,
  barberId: userId,
  status: 'processing',
  amountCents: 3603,
  scheduledCutoff: '2026-11-22T23:00:00Z',
  reason: null,
  heldAt: null,
  nextAction: null,
  checkAfter: null,
  estimatedArrival: '2026-11-25T01:00:00Z',
  holdingDeadline: null,
};
function page(
  rows: unknown[] = [entry],
  items: unknown[] = [payout],
  next = false,
) {
  return barberEarningsPageSchema.parse({
    earnings: rows,
    nextCursor: next ? { id, createdAt } : null,
    summary: {
      totals: {
        pending: 1,
        available: 1125,
        queued_for_payout: 3603,
        paid_out: 0,
      },
      payout: {
        timezone: 'Australia/Sydney',
        nextProcessingAt: '2026-11-29T23:00:00Z',
        items,
        holds: [],
        nextItemCursor: null,
        nextHoldCursor: null,
      },
    },
  });
}
const mockedHistory = () =>
  jest.fn<
    ReturnType<BarberEarningsApi['history']>,
    Parameters<BarberEarningsApi['history']>
  >();

async function mount(history: BarberEarningsApi['history']) {
  const query = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const api = { history, payouts: jest.fn() } satisfies BarberEarningsApi;
  const onBooking = jest.fn();
  const view = (focused: boolean) => (
    <QueryClientProvider client={query}>
      <BarberEarningsScreen
        api={api}
        userId={userId}
        focused={focused}
        onBooking={onBooking}
      />
    </QueryClientProvider>
  );
  const rendered = await render(view(true));
  return { rendered, view, onBooking };
}

test.each(EARNING_STATUS)(
  'renders %s with the stored amounts and a booking link',
  async (status) => {
    const onBooking = jest.fn();
    const earning = page([{ ...entry, status }]).earnings[0]!;
    await render(
      <EarningCard
        earning={earning}
        date={new Intl.DateTimeFormat('en-AU')}
        onBooking={onBooking}
      />,
    );
    expect(
      screen.getByText(getStatusPresentation('earning', status).label),
    ).toBeVisible();
    expect(
      screen.getByText('Cancellation inconvenience earning'),
    ).toBeVisible();
    expect(screen.getByText('Original gross')).toBeVisible();
    expect(screen.getByText('A$45.03')).toBeVisible();
    expect(screen.getByText('A$0.00')).toBeVisible();
    expect(screen.getByText('A$11.25')).toBeVisible();
    await fireEvent.press(screen.getByRole('button', { name: 'View booking' }));
    expect(onBooking).toHaveBeenCalledWith(bookingId);
  },
);

test('shows loading before the earnings response', async () => {
  await mount(
    mockedHistory().mockImplementation(() => new Promise(() => undefined)),
  );
  expect(
    screen.getByRole('progressbar', { name: 'Loading earnings…' }),
  ).toBeVisible();
  expect(screen.queryByText('No earnings yet')).toBeNull();
});

test('distinguishes a retryable failure from no earnings', async () => {
  const history = mockedHistory()
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(page([], []));
  await mount(history);
  expect(
    await screen.findByText('Earnings could not be loaded.'),
  ).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('No earnings yet')).toBeVisible();
  expect(
    screen.getByText(
      'Your first earning will appear after a booking payment is confirmed.',
    ),
  ).toBeVisible();
});

test('shows the QuickTrimr balance, Sydney schedule and payout corrections without a stale arrival estimate', async () => {
  const history = mockedHistory().mockResolvedValue(page());
  const { rendered, view } = await mount(history);
  expect(
    await screen.findByText(
      'This is your QuickTrimr balance. It isn’t money in your bank account yet.',
    ),
  ).toBeVisible();
  expect(screen.getByText('Next scheduled processing')).toBeVisible();
  expect(screen.getByText('Australia/Sydney')).toBeVisible();
  await fireEvent.press(
    screen.getByRole('button', { name: 'Payout activity' }),
  );
  expect(await screen.findByText(/^Estimated bank arrival/)).toBeVisible();
  expect(screen.queryByText('Paid')).toBeNull();

  history.mockResolvedValue(
    page(
      [entry],
      [
        {
          ...payout,
          status: 'failed',
          reason: 'bank_payout_failed',
          nextAction: 'Review and correct the account in Stripe.',
          checkAfter: '2026-11-29T23:00:00Z',
        },
      ],
    ),
  );
  await rendered.rerender(view(false));
  await rendered.rerender(view(true));
  expect(await screen.findByText('Bank payout failed')).toBeVisible();
  expect(
    screen.getByText('Review and correct the account in Stripe.'),
  ).toBeVisible();
  expect(screen.getByText(/^Next review/)).toBeVisible();
  expect(screen.queryByText(/^Estimated bank arrival/)).toBeNull();
  expect(screen.queryByText('Paid')).toBeNull();
});

test('shows uncertainty when a processing payout has no arrival estimate', async () => {
  await mount(
    mockedHistory().mockResolvedValue(
      page([entry], [{ ...payout, estimatedArrival: null }]),
    ),
  );
  await fireEvent.press(
    await screen.findByRole('button', { name: 'Payout activity' }),
  );
  expect(
    await screen.findByText('A bank arrival estimate is unavailable.'),
  ).toBeVisible();
});

test('passes both history cursor fields and keeps all-time totals when older rows load', async () => {
  const history = mockedHistory()
    .mockResolvedValueOnce(page([entry], [], true))
    .mockResolvedValueOnce(
      barberEarningsPageSchema.parse({
        summary: null,
        earnings: [
          { ...entry, id: bookingId, inconvenience: false, status: 'reversed' },
        ],
        nextCursor: null,
      }),
    );
  await mount(history);
  await fireEvent.press(
    await screen.findByRole('button', { name: 'Load older earnings' }),
  );
  await waitFor(() =>
    expect(history).toHaveBeenLastCalledWith(
      { id, createdAt },
      expect.anything(),
    ),
  );
  expect(await screen.findByText('Reversed')).toBeVisible();
  expect(screen.getAllByText('A$11.25').length).toBeGreaterThan(1);
});
