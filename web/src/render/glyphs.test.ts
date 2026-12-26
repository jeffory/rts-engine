import { describe, expect, test } from "vitest";
import { pack } from "./glyphs.ts";

describe("pack", () => {
  test("puts words side by side, and goes on in the next line", () => {
    expect(pack([30, 40, 50], 20, 100, 60)).toEqual([
      { x: 0, y: 0 },
      { x: 31, y: 0 },
      { x: 0, y: 21 },
    ]);
  });

  test("leaves out what there is no room for", () => {
    expect(pack([80, 200, 80, 10], 20, 100, 40)).toEqual([
      { x: 0, y: 0 },
      undefined,
      undefined,
      { x: 81, y: 0 },
    ]);
  });
});
