import { defineConfig } from '@playwright/test'
const baseURL = process.env.E2E_URL || 'http://127.0.0.1:5197/'
export default defineConfig({
  testDir: 'e2e',
  use: { baseURL, channel: process.env.CHROME_CHANNEL || 'chrome', trace: 'retain-on-failure' },
  expect: { timeout: 10000 },
  webServer: process.env.E2E_URL
    ? undefined
    : {
        command: 'npm run dev -- --host 127.0.0.1 --port 5197 --strictPort --bypass-lock',
        url: baseURL,
        reuseExistingServer: true,
      },
})
