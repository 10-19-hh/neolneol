import { defineConfig, devices } from '@playwright/test'

const PORT = 3471
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    ...devices['iPhone 13'],
    viewport: { width: 375, height: 812 },
    browserName: 'chromium',
    channel: 'chrome',
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
  },
  webServer: {
    command: 'node --import tsx ../server/src/index.ts',
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { RATE_LIMIT_SCALE: '50', PORT: String(PORT), BEDROCK_DISABLED: '1', SEOUL_API_KEY: '', NODE_ENV: 'production' },
  },
})
