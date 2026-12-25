import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 3,
  outputDir: "test-results",
  reporter: "line",
  use: {
    baseURL: "http://localhost:5199",
    channel: "chromium",
    viewport: { width: 1600, height: 900 },
    // Without these, headless Chrome renders in software and timings mean nothing.
    launchOptions: { args: ["--use-angle=gl-egl", "--ignore-gpu-blocklist"] },
  },
  webServer: {
    command: "npx vite --port 5199 --strictPort",
    url: "http://localhost:5199",
    reuseExistingServer: false,
  },
});
