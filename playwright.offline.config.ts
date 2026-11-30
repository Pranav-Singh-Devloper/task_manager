import { defineConfig, devices } from '@playwright/test';

/**
 * Working offline needs the real built app: the service worker only runs in production. Build first
 * (npm run build); each test starts its own server behind a small proxy that can play "server down" and
 * "Render waking up" (tests/offline/harness.ts).
 */
export default defineConfig({
  testDir: 'tests/offline',
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure', reducedMotion: 'reduce' },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
});
