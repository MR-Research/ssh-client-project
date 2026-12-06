// Playwright config for the browser-level e2e evidence suite (e2e/).
// Kept separate from jest (which only matches **/__tests__/**).
const { defineConfig } = require('playwright/test');

module.exports = defineConfig({
  testDir: './e2e',
  timeout: 30000,
  expect: { timeout: 5000 },
  use: {
    headless: true,
    viewport: { width: 1280, height: 900 },
  },
  reporter: [['list']],
  workers: 1,
});
