import { defineConfig } from "@playwright/test";

const viewport = (width, height) => ({
  viewport: { width, height },
  deviceScaleFactor: 2,
});

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:8741",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node server.js",
    url: "http://127.0.0.1:8741",
    reuseExistingServer: true,
    timeout: 15000,
  },
  projects: [
    { name: "320", use: viewport(320, 568) },
    { name: "390", use: viewport(390, 844) },
  ],
});
