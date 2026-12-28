import { expect, test } from "vitest";
import { aboutPoint } from "./about-point.ts";

test("points are told with what they bring, and what is in danger with what to do", () => {
  const quarry = { place: "East quarry", income: 90 };
  expect(aboutPoint({ kind: "point-ours", ...quarry })).toEqual({
    words: "East quarry is ours",
    more: "+90 a minute",
  });
  expect(aboutPoint({ kind: "point-losing", ...quarry })).toEqual({
    words: "Losing the East quarry",
    more: "Send somebody",
  });
  expect(aboutPoint({ kind: "point-lost", place: "Old pumps", income: 1200 })).toEqual({
    words: "Old pumps are lost",
    more: "−1,200 a minute",
  });
  expect(aboutPoint({ kind: "raid" })).toBeUndefined();
});
