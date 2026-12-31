import { defineConfig, devices } from '@playwright/test'
import { existsSync } from 'node:fs'

// The sandbox ships a Chromium build; use it when present, otherwise Playwright's own download.
const sandboxChromium = '/opt/pw-browsers/chromium'
const executablePath = process.env.PW_CHROMIUM_PATH || (existsSync(sandboxChromium) ? sandboxChromium : undefined)

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
    // An active service worker answers chunk requests from its precache, which bypasses page.route() and makes the "slow chunk" loader tests
    // pass or fail depending on whether the worker has taken control yet. Only the PWA spec needs it.
    serviceWorkers: 'block',
    // New accounts get the welcome setup, a modal that would sit over every other spec. Only onboarding.spec.js opts back in.
    storageState: {
      cookies: [],
      origins: [{ origin: 'http://localhost:4173', localStorage: [{ name: 'lifetrack:onboarding:skip', value: '1' }] }],
    },
    launchOptions: { executablePath, args: ['--no-sandbox'] },
  },
  projects: [
    { name: 'desktop', testIgnore: /responsive|visual/, use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /responsive/ },
    // The pictures of every page, for the comparison with main: only scripts/look.sh runs them, `pnpm test:e2e` does not.
    // Partial raster draws only the part of the page that changed, and the edge of a button then depends on what was drawn before it.
    {
      name: 'visual',
      testMatch: /visual\.spec/,
      use: { ...devices['Desktop Chrome'], launchOptions: { executablePath, args: ['--no-sandbox', '--disable-partial-raster'] } },
    },
  ],
  // Builds in DEV mode (no Supabase env) so the suite is hermetic.
  webServer: {
    command: 'pnpm build && pnpm preview',
    // The hermetic suite runs against the in-browser local backend, which production builds refuse unless explicitly opted in.
    env: { VITE_LOCAL_MODE: 'true' },
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 180_000,
  },
})
