import { expect, test } from "vitest";
import { describeBuild } from "./build-stamp.ts";

test("says when it was built, in the time of whoever reads it", () => {
  const built = "2026-12-26T23:05:09.000Z";
  expect(describeBuild(built, "en-GB", "UTC")).toBe("Built 26 Dec 2026, 23:05");
  expect(describeBuild(built, "en-GB", "Australia/Brisbane")).toBe("Built 27 Dec 2026, 09:05");
});

test("a development server has no build to speak of", () => {
  expect(describeBuild("")).toBe("Development version");
});
