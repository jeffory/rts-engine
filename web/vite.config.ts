import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** The page shows this, so that everybody knows which version they look at. */
const buildTime: Plugin = {
  name: "build-time",
  config: (_, { command }) => ({
    define: { __BUILT__: JSON.stringify(command === "build" ? new Date().toISOString() : "") },
  }),
};

export default defineConfig({
  plugins: [buildTime],
  // Unit data and scenarios live in the repository root, next to the crates.
  server: { fs: { allow: [".."] } },
  worker: { format: "es" },
  test: { include: ["src/**/*.test.ts"] },
});
