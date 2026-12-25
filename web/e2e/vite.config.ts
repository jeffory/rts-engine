import { mergeConfig } from "vitest/config";
import base from "../vite.config.ts";

/**
 * With a cache of its own, this server runs next to `npm run dev`. Editing
 * files during a test must not reload the page.
 */
export default mergeConfig(base, {
  cacheDir: "node_modules/.vite-e2e",
  server: { hmr: false, watch: null },
});
