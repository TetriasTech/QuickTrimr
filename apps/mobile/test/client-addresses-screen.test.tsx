import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';

import { ClientAddressesScreen } from '../src/features/addresses/client-addresses-screen';

jest.mock('../src/features/session/session-provider', () => ({
  useMobileSession: () => ({ supabase: mockSupabase }),
}));
jest.mock('../src/features/addresses/client-addresses', () => ({
  ...jest.requireActual('../src/features/addresses/client-addresses'),
  clientAddressOperation: (...args: unknown[]) => mockOperation(...args),
  useClientAddresses: () => ({
    data: { pages: [{ addresses: [saved] }] },
    isPending: false,
    isError: false,
  }),
}));

const userId = '11111111-1111-4111-8111-111111111111';
const mockSupabase = {};
const mockOperation = jest.fn();
const saved = {
  id: '22222222-2222-4222-8222-222222222222',
  label: 'Home',
  line1: '12 Sample Lane',
  unit: '',
  suburb: 'Sydney',
  state: 'NSW',
  postcode: '2000',
  accessNotes: '',
};
const candidate = {
  directoryId: 'demo-directory-office',
  line1: '1 Example Street',
  unit: '',
  suburb: 'Sydney',
  state: 'NSW',
  postcode: '2000',
};

async function mount(onSelect?: (id: string) => void) {
  const cache = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { gcTime: 0 },
    },
  });
  await render(
    <QueryClientProvider client={cache}>
      <ClientAddressesScreen
        userId={userId}
        onBack={jest.fn()}
        {...(onSelect ? { onSelect } : {})}
      />
    </QueryClientProvider>,
  );
}

test('saved addresses open a compact edit form and keep the full address when only the label changes', async () => {
  mockOperation.mockResolvedValueOnce({
    operation: 'update',
    onboardingComplete: true,
    address: { ...saved, label: 'Work' },
  });
  await mount();
  await fireEvent.press(
    screen.getByRole('button', { name: /Edit Home, 12 Sample Lane/ }),
  );
  expect(
    screen.getByRole('header', { name: 'Edit address' }),
  ).toBeOnTheScreen();
  expect(screen.queryByLabelText('Street address')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Address label'), 'Work');
  await fireEvent.press(screen.getByRole('button', { name: 'Save address' }));
  const { id, ...address } = saved;
  await waitFor(() =>
    expect(mockOperation).toHaveBeenCalledWith(mockSupabase, userId, {
      operation: 'update',
      id,
      address: { ...address, label: 'Work' },
    }),
  );
  expect(
    await screen.findByRole('header', { name: 'Locations' }),
  ).toBeOnTheScreen();
});

test('search can select a resolved address and save it from the short details form', async () => {
  const select = jest.fn();
  const newId = '33333333-3333-4333-8333-333333333333';
  mockOperation
    .mockResolvedValueOnce({ operation: 'search', candidates: [candidate] })
    .mockResolvedValueOnce({
      operation: 'create',
      onboardingComplete: true,
      address: { ...candidate, id: newId, label: 'Work', accessNotes: '' },
    });
  await mount(select);
  await fireEvent.press(screen.getByRole('button', { name: 'Add address' }));
  await fireEvent.changeText(
    screen.getByLabelText('Search Australian addresses'),
    'Example Street',
  );
  await fireEvent.press(
    await screen.findByRole('button', { name: /1 Example Street, Sydney/ }),
  );
  expect(screen.queryByLabelText('Street address')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Address label'), 'Work');
  await fireEvent.press(screen.getByRole('button', { name: 'Save address' }));
  const { directoryId, ...address } = candidate;
  await waitFor(() =>
    expect(mockOperation).toHaveBeenCalledWith(mockSupabase, userId, {
      operation: 'create',
      directoryId,
      address: { ...address, label: 'Work', accessNotes: '' },
    }),
  );
  expect(select).toHaveBeenCalledWith(newId);
});
