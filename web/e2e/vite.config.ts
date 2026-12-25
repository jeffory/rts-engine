import { mergeConfig } from "vitest/config";
import base from "../vite.config.ts";

/** With a cache of its own, this server runs next to `npm run dev`. */
export default mergeConfig(base, { cacheDir: "node_modules/.vite-e2e" });
