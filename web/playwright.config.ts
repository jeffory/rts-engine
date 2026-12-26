import { defineConfig } from "@playwright/test";

const TIMING = /performance\.spec\.ts/;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 3,
  outputDir: "test-results",
  reporter: "line",
  use: {
    baseURL: "http://localhost:5199",
    channel: "chromium",
    // Without these, headless Chrome renders in software. With ANGLE's OpenGL
    // backend instead of Vulkan it stops at 30 fps even on an empty page. Two
    // minutes after its start Chrome asks once what WebGPU could do here, and
    // all pages stand still for 150 ms. The timing tests would take that for ours,
    // so it has to ask at once.
    launchOptions: {
      args: [
        "--use-angle=vulkan",
        "--enable-features=Vulkan",
        "--ignore-gpu-blocklist",
        "--collect-dawn-info-eagerly",
      ],
    },
  },
  projects: [
    { name: "behaviour", testIgnore: TIMING, use: { viewport: { width: 1600, height: 900 } } },
    {
      // Runs after the others and one test at a time, so nothing shares the GPU.
      name: "performance",
      testMatch: TIMING,
      dependencies: ["behaviour"],
      fullyParallel: false,
      use: { viewport: { width: 1920, height: 1080 } },
    },
  ],
  webServer: {
    command: "npx vite --config e2e/vite.config.ts --port 5199 --strictPort",
    url: "http://localhost:5199",
    reuseExistingServer: false,
  },
});
