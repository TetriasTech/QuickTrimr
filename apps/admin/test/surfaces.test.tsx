// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { Button } from '@/components/ui/button';
import { DisputeQueue } from '@/features/disputes/dispute-queue';

import ErrorBoundary from '../app/error';
import { GET as forbiddenResponse } from '../app/forbidden/route';
import Loading from '../app/loading';
import LoginPage from '../app/login/page';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => {
  cleanup();
  refresh.mockClear();
});
vi.mock('@/lib/auth/actions', () => ({
  signInAdmin: vi.fn(),
  signOutAdmin: vi.fn(),
}));
vi.mock('@/features/disputes/actions', () => ({ listDisputes: vi.fn() }));

it('renders the public sign-in form with a password input and expiry status', async () => {
  render(
    await LoginPage({ searchParams: Promise.resolve({ reason: 'expired' }) }),
  );
  expect(screen.getByRole('status').textContent).toContain(
    'Your session ended.',
  );
  expect(screen.getByLabelText('Password').getAttribute('type')).toBe(
    'password',
  );
  const button = screen.getByRole('button', { name: 'Sign in' });
  expect(button.getAttribute('data-slot')).toBe('button');
  expect(button.closest('form')).toBeTruthy();
});

it('provides a safe return path for a non-admin with an actual 403 status', async () => {
  const response = forbiddenResponse();
  expect(response.status).toBe(403);
  expect(await response.text()).toContain('href="/login"');
});

it('announces loading without rendering private placeholder content', () => {
  render(<Loading />);
  expect(screen.getByRole('status').textContent).toBe(
    'Loading admin workspace…',
  );
});

it('shows an empty dispute queue with its filter still available', () => {
  render(
    <DisputeQueue
      initial={{
        status: 'ready',
        statusFilter: 'active',
        cursor: null,
        page: {
          results: [],
          nextCursor: null,
          evaluatedAt: '2026-12-06T04:00:00Z',
        },
      }}
    />,
  );
  expect(
    screen.getByRole('heading', { name: 'No disputes found' }),
  ).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Status' })).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
});

it('shows a generic error, hides raw error details, and requests a fresh server response when retrying', () => {
  const reset = vi.fn();
  render(
    <ErrorBoundary
      error={new Error('sensitive backend diagnostic')}
      reset={reset}
    />,
  );
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByText(/sensitive backend diagnostic/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(refresh).toHaveBeenCalledOnce();
  expect(reset).toHaveBeenCalledOnce();
});

it('preserves native disabled button semantics', () => {
  const action = vi.fn();
  render(
    <Button disabled onClick={action}>
      Unavailable
    </Button>,
  );
  fireEvent.click(screen.getByRole('button'));
  expect(action).not.toHaveBeenCalled();
});
