import { USER_ROLE_VALUE } from '@quicktrimr/shared';
import { API_FIXTURES } from '@quicktrimr/validation/fixtures';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { requireAdmin } from '@/lib/auth/require-admin';
import { readAdminSession } from '@/lib/auth/session';

import AdminLayout from '../app/(admin)/layout';
import AdminPage from '../app/(admin)/page';

import type { AdminAccess } from '@/lib/auth/provider';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/session', () => ({ readAdminSession: vi.fn() }));
vi.mock('@/lib/auth/actions', () => ({
  signInAdmin: vi.fn(),
  signOutAdmin: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));

const sessionReader = vi.mocked(readAdminSession);
const overviewRpc = vi.hoisted(() => vi.fn());
const overview = API_FIXTURES['admin-view-platform-analytics'].response;
const adminPage = (params: Record<string, string> = {}) =>
  AdminPage({ searchParams: Promise.resolve(params) });
vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [] }),
}));
vi.mock('@/lib/auth/provider', () => ({
  createAdminProvider: () => ({ rpc: overviewRpc }),
}));
afterEach(() => vi.resetAllMocks());

describe('RULE-ADMIN-01 server boundary', () => {
  it('denies missing sessions', async () => {
    sessionReader.mockResolvedValue({ status: 'anonymous' });
    await expect(requireAdmin()).rejects.toThrow('REDIRECT:/login');
  });

  it('denies a forbidden session without rendering the page or layout', async () => {
    sessionReader.mockResolvedValue({ status: 'forbidden' });
    await expect(requireAdmin()).rejects.toThrow('REDIRECT:/forbidden');
    await expect(adminPage()).rejects.toThrow('REDIRECT:/forbidden');
    await expect(AdminLayout({ children: 'private child' })).rejects.toThrow(
      'REDIRECT:/forbidden',
    );
  });

  it('allows only a server-resolved admin and renders the guarded shell with its identity', async () => {
    const session = {
      userId: 'server-verified-id',
      role: USER_ROLE_VALUE.ADMIN,
    };
    sessionReader.mockResolvedValue({
      status: 'active',
      userId: session.userId,
    });
    expect(await requireAdmin()).toEqual(session);
    overviewRpc
      .mockResolvedValueOnce({ data: overview, error: null })
      .mockResolvedValueOnce({ data: { notice: null }, error: null })
      .mockResolvedValueOnce({ data: { occurredAt: null }, error: null });
    const page = await adminPage();
    const layout = await AdminLayout({ children: page });
    const html = renderToStaticMarkup(layout);
    expect(html).toContain('No active dispute notices');
    expect(overviewRpc).toHaveBeenNthCalledWith(
      1,
      'admin_view_platform_analytics',
      {
        p_from: null,
        p_to: null,
        p_attention: null,
        p_after_at: null,
        p_after_id: null,
      },
    );
    expect(overviewRpc).toHaveBeenNthCalledWith(2, 'get_latest_dispute_notice');
    expect(overviewRpc).toHaveBeenNthCalledWith(
      3,
      'get_latest_payout_attention_notice',
    );
    expect(html).toContain('data-admin-shell');
    expect(html).toContain('Account: server-verified-id');
    expect(html).toContain('Admin navigation');
  });

  it('does not continue a protected page while role verification is pending', async () => {
    const pending = Promise.withResolvers<AdminAccess>();
    sessionReader.mockReturnValue(pending.promise);
    let continued = false;
    const render = adminPage().then((page) => {
      continued = true;
      return page;
    });
    await Promise.resolve();
    expect(continued).toBe(false);
    expect(overviewRpc).not.toHaveBeenCalled();
    pending.resolve({ status: 'anonymous' });
    await expect(render).rejects.toThrow('REDIRECT:/login');
    expect(continued).toBe(false);
  });

  it('fails closed if session verification throws', async () => {
    sessionReader.mockRejectedValue(new Error('verification unavailable'));
    await expect(adminPage()).rejects.toThrow('verification unavailable');
    await expect(AdminLayout({ children: 'private child' })).rejects.toThrow(
      'verification unavailable',
    );
  });

  it('renders the verified reference and current status and fails closed on a read error', async () => {
    sessionReader.mockResolvedValue({
      status: 'active',
      userId: 'server-verified-id',
    });
    const disputeId = '8eb16a63-8f36-4fe0-a28a-2f2ff184c752';
    overviewRpc
      .mockResolvedValueOnce({ data: overview, error: null })
      .mockResolvedValueOnce({
        data: { notice: { disputeId, status: 'under_review' } },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { occurredAt: '2026-12-12T00:15:00.000Z' },
        error: null,
      });
    const html = renderToStaticMarkup(await adminPage());
    expect(html).toContain(disputeId);
    expect(html).toContain('Under review');
    expect(html).toContain('Latest recorded payout alert');
    expect(html).toContain('href="/payouts/attention"');
    overviewRpc.mockResolvedValueOnce({ error: { message: 'server details' } });
    await expect(adminPage()).rejects.toThrow('Admin overview unavailable.');
  });

  it('sends an expired session to the sign-in explanation', async () => {
    sessionReader.mockResolvedValue({ status: 'expired' });
    await expect(requireAdmin()).rejects.toThrow(
      'REDIRECT:/login?reason=expired',
    );
  });
});
