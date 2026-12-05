import 'server-only';
import { cookies } from 'next/headers';

import { createAdminProvider } from './provider';
import { requireAdmin } from './require-admin';

export async function createVerifiedAdminReader() {
  await requireAdmin();
  const store = await cookies();
  return createAdminProvider({ getAll: () => store.getAll() });
}
