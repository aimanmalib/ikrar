import { defineConfig, devices } from '@playwright/test';

// BASE_URL points at a running server (local `pnpm start` or the live site). The checks press the real buttons.
export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  retries: 1,
  reporter: 'line',
  use: { baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:8080', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } } },
    { name: 'iphone13-webkit', use: { ...devices['iPhone 13'] } },
  ],
});
