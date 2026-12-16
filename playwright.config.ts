import { defineConfig } from '@playwright/test';

// `npm run e2e` builds first; the web server copies examples/receipt-demo to e2e/.fixture and serves it.
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:4398', viewport: { width: 1440, height: 900 } },
  webServer: {
    command: 'node e2e/serve-fixture.mjs 4398',
    url: 'http://127.0.0.1:4398/api/state',
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
