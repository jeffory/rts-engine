import { expect, test } from "vitest";
import { beginning } from "./recordings.ts";

test("silence before a sound is skipped", () => {
  const samples = new Float32Array(1000).fill(0.0005, 0, 400).fill(0.5, 400);
  expect(beginning(samples)).toBe(400);
  expect(beginning(new Float32Array(10))).toBe(0);
});
