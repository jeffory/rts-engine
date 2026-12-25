import { expect, test } from "vitest";
import { softCurve } from "./speaker.ts";

test("quiet sounds pass as they are, and nothing comes out at full level", () => {
  const curve = softCurve(2001);
  const at = (x: number) => curve[Math.round(((x + 1) / 2) * 2000)] ?? Number.NaN;
  for (const x of [-0.6, -0.1, 0, 0.3, 0.69]) expect(at(x)).toBeCloseTo(x, 3);
  expect(at(1)).toBeLessThan(0.98);
  expect(at(1)).toBeGreaterThan(at(0.9));
  expect(at(-1)).toBeCloseTo(-at(1), 6);
});
