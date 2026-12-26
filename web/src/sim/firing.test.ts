import { expect, test } from "vitest";
import { decodeFirings } from "./firing.ts";

test("what an order to fire at a place comes to is read for each unit", () => {
  const rest = [-1, 0, 12_800, 18_000, 12_850, 9_600, 210, 610, -1];
  const read = (words: number[]) => decodeFirings(new Int32Array(words).buffer);
  const [free, held] = read([4, 0, ...rest, 5, 2, 3, 1, 100, 200, 300, 400, 250, 550, 0]);
  expect(free).toEqual({
    unit: 4,
    verdict: "fires",
    whom: undefined,
    queued: false,
    from: { x: 128, z: 180 },
    at: { x: 128.5, z: 96 },
    spread: 2.1,
    danger: 6.1,
    walls: undefined,
  });
  expect(held).toMatchObject({ verdict: "own-side", whom: 3, queued: true, walls: "nothing" });
  const verdicts = [0, 1, 2, 3, 4, 5].map((word) => read([1, word, ...rest])[0]?.verdict);
  expect(verdicts).toEqual(["fires", "short", "own-side", "too-close", "too-far", "blocked"]);
  expect(read([])).toEqual([]);
});
