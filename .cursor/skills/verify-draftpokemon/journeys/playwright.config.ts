import { defineConfig, devices } from '@playwright/test'

// Run through ../scripts/verify.mjs drive, which checks the instance and sets these.
const { VERIFY_BASE_URL: baseURL, VERIFY_DIR: dir } = process.env
if (!baseURL || !dir) throw new Error('Run the journeys through verify.mjs drive.')

export default defineConfig({
  testDir: '.',
  testMatch: '*.verify.ts',
  outputDir: `${dir}/test-results`,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    colorScheme: 'light',
    serviceWorkers: 'block',
    permissions: ['clipboard-read', 'clipboard-write'],
  },
})
