const { defineConfig } = require('playwright/test');
if (!process.env.QA_TEST_URL) throw new Error('Run python -m qa.browser');
module.exports = defineConfig({
  testDir: './tests/ui', workers: 1, retries: 0, timeout: 20000,
  use: {
    baseURL: process.env.QA_TEST_URL,
    browserName: 'chromium', channel: process.env.QA_BROWSER || undefined,
    viewport: { width: 1360, height: 900 }, locale: 'en-GB',
    trace: 'retain-on-failure'
  },
  outputDir: 'artifacts/ui',
  reporter: [['list'], ['./qa/reporter.js']]
});
