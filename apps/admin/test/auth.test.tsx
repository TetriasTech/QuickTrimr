import { USER_ROLE_VALUE } from '@quicktrimr/shared';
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
const noticeRpc = vi.hoisted(() => vi.fn());
vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [] }),
}));
vi.mock('@/lib/auth/provider', () => ({
  createAdminProvider: () => ({ rpc: noticeRpc }),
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
    await expect(AdminPage()).rejects.toThrow('REDIRECT:/forbidden');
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
    noticeRpc.mockResolvedValue({ data: { notice: null }, error: null });
    const page = await AdminPage();
    const layout = await AdminLayout({ children: page });
    const html = renderToStaticMarkup(layout);
    expect(html).toContain('No active disputes');
    expect(noticeRpc).toHaveBeenCalledExactlyOnceWith(
      'get_latest_dispute_notice',
    );
    expect(html).toContain('data-admin-shell');
    expect(html).toContain('Account: server-verified-id');
    expect(html).toContain('Admin navigation');
  });

  it('does not continue a protected page while role verification is pending', async () => {
    const pending = Promise.withResolvers<AdminAccess>();
    sessionReader.mockReturnValue(pending.promise);
    let continued = false;
    const render = AdminPage().then((page) => {
      continued = true;
      return page;
    });
    await Promise.resolve();
    expect(continued).toBe(false);
    expect(noticeRpc).not.toHaveBeenCalled();
    pending.resolve({ status: 'anonymous' });
    await expect(render).rejects.toThrow('REDIRECT:/login');
    expect(continued).toBe(false);
  });

  it('fails closed if session verification throws', async () => {
    sessionReader.mockRejectedValue(new Error('verification unavailable'));
    await expect(AdminPage()).rejects.toThrow('verification unavailable');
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
    noticeRpc.mockResolvedValueOnce({
      data: { notice: { disputeId, status: 'under_review' } },
      error: null,
    });
    const html = renderToStaticMarkup(await AdminPage());
    expect(html).toContain(disputeId);
    expect(html).toContain('Under review');
    noticeRpc.mockResolvedValueOnce({ error: { message: 'server details' } });
    await expect(AdminPage()).rejects.toThrow('Dispute notice unavailable.');
  });

  it('sends an expired session to the sign-in explanation', async () => {
    sessionReader.mockResolvedValue({ status: 'expired' });
    await expect(requireAdmin()).rejects.toThrow(
      'REDIRECT:/login?reason=expired',
    );
  });
});
