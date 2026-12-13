import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const requireAdmin = createRequire(
  new URL('../../apps/admin/package.json', import.meta.url),
);
const { defineConfig, devices } = requireAdmin('@playwright/test');

const app = process.env.QUICKTRIMR_ADMIN_SMOKE_APP;
if (!app || !process.env.QUICKTRIMR_ADMIN_SMOKE_FIXTURES)
  throw new Error('Run pnpm test:admin-smoke for the seeded dashboard.');

const baseURL = 'http://127.0.0.1:3104';
export default defineConfig({
  testDir: '.',
  testMatch: 'admin-smoke.spec.mjs',
  outputDir: resolve(app, '../../playwright-results'),
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: { ...devices['Desktop Chrome'], baseURL },
  webServer: {
    command: './node_modules/.bin/next start --hostname 127.0.0.1 --port 3104',
    cwd: app,
    url: baseURL + '/login',
    reuseExistingServer: false,
  },
});
