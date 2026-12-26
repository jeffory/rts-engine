import { expect, test } from "vitest";
import { outline } from "./icons.ts";

test("an icon can be painted from all of its lines", () => {
  const lines = outline("bunker");
  expect(lines.match(/M/g)).toHaveLength(2);
  expect(lines).not.toMatch(/[<"=]/);
});
