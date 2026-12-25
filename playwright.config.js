import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./playwright",
  timeout: 30000,
  retries: 0,
  use: {
    baseURL: "http://127.0.0.1:4173",
    headless: true,
    viewport: { width: 1366, height: 768 },
    screenshot: "only-on-failure",
    trace: "off",
  },
  webServer: {
    command: "npx serve -s build -l 4173",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: true,
    timeout: 120000,
  },
  projects: [
    { name: "msedge", use: { channel: "msedge" } },
  ],
});
