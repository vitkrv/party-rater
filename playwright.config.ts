import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  use: { baseURL: 'http://localhost:4173', channel: process.env.BROWSER_CHANNEL },
  webServer: {
    command: 'npm run build && npm run preview -- --host localhost --strictPort',
    env: { VITE_USE_EMULATORS: 'true' },
    url: 'http://localhost:4173',
    timeout: 60000,
  },
})
