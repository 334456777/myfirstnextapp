'use strict';

const { defineConfig, devices } = require('@playwright/test');
const { PORT, BASE_URL, DATA_PATH } = require('./e2e/config');

module.exports = defineConfig({
  testDir: './e2e',

  // The backend has a single JSON file, so tests share state — run them serially.
  fullyParallel: false,
  workers: 1,

  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'list' : [['list'], ['html', { open: 'never' }]],

  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
  },

  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],

  // Boot a throwaway pay-service against a temp data file (never the real one).
  // dev.js = the same app with the Cloudflare Access check replaced by a fixed identity.
  webServer: {
    command: 'node dev.js',
    url: `${BASE_URL}/api/monthly-statement`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
    env: {
      PORT: String(PORT),
      MONTHLY_STATEMENT_DATA_PATH: DATA_PATH,
    },
  },
});
