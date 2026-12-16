import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const configDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * The Dapti chat on the home, end to end, on desktop and on a phone. Its own
 * instance (web :3410, api :4410) with the chat switched on and a local
 * stand-in for Dapti on :4499 (qa/dapti-mock.mjs), booted by qa/dev-dapti.sh.
 *
 * Run from the repo root:  pnpm exec playwright test -c qa/playwright.dapti.config.ts
 * PW_CHANNEL=chrome runs it on the installed Chrome when Playwright's own
 * browser build is not downloaded. QA_DAPTI_WEB_PORT, QA_DAPTI_API_PORT and
 * QA_DAPTI_MOCK_PORT move the three ports (the boot script and the specs read
 * them too).
 */
const channel = process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {};
const webPort = process.env.QA_DAPTI_WEB_PORT ?? '3410';
const apiPort = process.env.QA_DAPTI_API_PORT ?? '4410';
export default defineConfig({
  testDir: './e2e',
  testMatch: /v2[0-9]-dapti-(chat|usage|workspace-switch|onboarding-menu)\.spec\.ts/,
  timeout: 45_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${webPort}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...channel } },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 }, ...channel } },
  ],
  webServer: [
    {
      command: 'bash dev-dapti.sh',
      cwd: configDir,
      url: `http://localhost:${webPort}/admin`,
      reuseExistingServer: true,
      timeout: 600_000,
    },
    // dev-dapti.sh starts the API beside the web, and the web answers first:
    // wait for the API too, or the first test can meet a home that cannot load.
    {
      command: 'node -e "setInterval(() => {}, 1 << 30)"',
      url: `http://localhost:${apiPort}/health`,
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
