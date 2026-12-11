import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';

import {
  ReliabilityNotice,
  useReliabilityNotice,
} from '../src/features/barber/screens/reliability-notice';
import { readOwnedRpc } from '../src/lib/api/read-owned-rpc';

jest.mock('../src/features/session/session-provider', () => ({
  useMobileSession: () => ({ supabase: {}, userId: 'local-barber-session' }),
}));
jest.mock('../src/lib/api/read-owned-rpc');
const read = jest.mocked(readOwnedRpc);
const caches: QueryClient[] = [];
const event = {
  eventId: 'd8599569-c47a-4723-a550-845aec42a202',
  occurredAt: '2026-12-10T22:00:00Z',
  previousLevel: 'restricted',
  level: 'suspended',
  previousCooldownUntil: '2026-12-10T22:15:00Z',
  cooldownUntil: null,
};

function Notice() {
  const result = useReliabilityNotice(true);
  return <ReliabilityNotice query={result} />;
}
async function renderNotice() {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  caches.push(cache);
  await render(
    <QueryClientProvider client={cache}>
      <Notice />
    </QueryClientProvider>,
  );
}
afterEach(async () => {
  await cleanup();
  for (const cache of caches.splice(0)) cache.clear();
  jest.resetAllMocks();
});

it('renders the committed level and cooldown change from the owner-only RPC', async () => {
  read.mockResolvedValue({ data: event, error: null } as Awaited<
    ReturnType<typeof readOwnedRpc>
  >);
  await renderNotice();
  await screen.findByText('Restricted → Suspended');
  expect(
    screen.getByText('The Available Now cooldown was cleared.'),
  ).toBeTruthy();
  expect(read).toHaveBeenCalledWith(
    {},
    'local-barber-session',
    'read_my_barber_reliability_notice',
    {},
    expect.anything(),
  );
});

it('shows no notice when the barber has no saved adjustment', async () => {
  read.mockResolvedValue({ data: null, error: null } as Awaited<
    ReturnType<typeof readOwnedRpc>
  >);
  await renderNotice();
  await waitFor(() =>
    expect(screen.queryByText('Reliability update')).toBeNull(),
  );
});

it('can retry a failed owner notice and render the recovered response', async () => {
  read.mockRejectedValueOnce(new Error('Offline'));
  read.mockResolvedValueOnce({ data: event, error: null } as Awaited<
    ReturnType<typeof readOwnedRpc>
  >);
  await renderNotice();
  await fireEvent.press(
    await screen.findByRole('button', { name: 'Retry reliability update' }),
  );
  expect(await screen.findByText('Restricted → Suspended')).toBeTruthy();
});
