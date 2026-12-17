import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const configDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * The live preview, tabs and history around the Dapti chat, its font,
 * color and logo choice cards (v25), the one look of every card (v26) and the
 * scripted onboarding (v29) with its funnel events (v30), end to end, on a
 * desktop and on a phone. Its own
 * instance (web :3420, api :4420) with the chat switched on and a local
 * stand-in for Dapti on :4498 (qa/dapti-preview-mock.mjs), booted by qa/dev-dapti-preview.sh.
 *
 * Run from the repo root:  pnpm exec playwright test -c qa/playwright.dapti-preview.config.ts
 * PW_CHANNEL=chrome runs it on the installed Chrome when Playwright's own
 * browser build is not downloaded. QA_DAPTI_PREVIEW_WEB_PORT,
 * QA_DAPTI_PREVIEW_API_PORT and QA_DAPTI_PREVIEW_MOCK_PORT move the three
 * ports (the boot script and the spec read them too).
 */
const channel = process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {};
const webPort = process.env.QA_DAPTI_PREVIEW_WEB_PORT ?? '3420';
export default defineConfig({
  testDir: './e2e',
  testMatch: /v(2(3-dapti-preview|5-dapti-(choice-preview|renders)|6-dapti-card-polish|8-page-translation|9-dapti-onboarding)|3(0-dapti-onboarding-funnel|1-dapti-onboarding-handoff))\.spec\.ts/,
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
  webServer: {
    command: 'bash dev-dapti-preview.sh',
    cwd: configDir,
    url: `http://localhost:${webPort}/admin`,
    reuseExistingServer: true,
    timeout: 600_000,
  },
});
