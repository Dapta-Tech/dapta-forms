import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const configDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * The live preview, tabs and history around the Dapti chat, end to end, on a
 * desktop and on a phone. Its own
 * instance (web :3420, api :4420) with the chat switched on and a local
 * stand-in for Dapti on :4498 (qa/dapti-preview-mock.mjs), booted by qa/dev-dapti-preview.sh.
 *
 * Run from the repo root:  pnpm exec playwright test -c qa/playwright.dapti-preview.config.ts
 * PW_CHANNEL=chrome runs it on the installed Chrome when Playwright's own
 * browser build is not downloaded.
 */
const channel = process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {};
export default defineConfig({
  testDir: './e2e',
  testMatch: /v23-dapti-preview\.spec\.ts/,
  timeout: 45_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3420',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...channel } },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 }, ...channel } },
  ],
  webServer: {
    command: 'bash dev-dapti-preview.sh',
    cwd: configDir,
    url: 'http://localhost:3420/admin',
    reuseExistingServer: true,
    timeout: 600_000,
  },
});
