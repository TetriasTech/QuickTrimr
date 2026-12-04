import { mobileEnv } from '@/lib/env';

export function developmentRegistrationEnabled() {
  if (!__DEV__) return false;
  const host = new URL(mobileEnv.supabaseUrl).hostname;
  return ['localhost', '127.0.0.1', '[::1]', '10.0.2.2'].includes(host);
}
