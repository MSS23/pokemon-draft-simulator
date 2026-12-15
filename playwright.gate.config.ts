import { defineConfig, devices } from '@playwright/test'

// Smoke for the local gate. Run it through `npm run check`, which builds the app
// with placeholder env and sets GATE_PORT and GATE_ARTIFACTS.
const port = process.env.GATE_PORT
const artifacts = process.env.GATE_ARTIFACTS
if (!port || !artifacts) throw new Error('GATE_PORT or GATE_ARTIFACTS is not set. Run the smoke through `npm run check`.')
const baseURL = `http://localhost:${port}`

export default defineConfig({
  testDir: './e2e',
  // Not *.spec.ts, so `npm run e2e` and vitest do not pick it up.
  testMatch: '**/*.gate.ts',
  outputDir: `${artifacts}/test-results`,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    colorScheme: 'light',
    serviceWorkers: 'block',
  },
  webServer: {
    command: `node node_modules/next/dist/bin/next start -p ${port}`,
    url: baseURL,
    timeout: 60_000,
    reuseExistingServer: false,
  },
})
