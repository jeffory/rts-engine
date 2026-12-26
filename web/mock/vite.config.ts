import { mergeConfig } from "vitest/config";
import base from "../vite.config.ts";

/** With a cache of its own, this server runs next to the others. */
export default mergeConfig(base, {
  cacheDir: "node_modules/.vite-mock",
  server: { host: "127.0.0.1", port: 5231, strictPort: true },
});
