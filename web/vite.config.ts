import { defineConfig } from "vitest/config";

export default defineConfig({
  // Unit data and scenarios live in the repository root, next to the crates.
  server: { fs: { allow: [".."] } },
  worker: { format: "es" },
  test: { include: ["src/**/*.test.ts"] },
});
