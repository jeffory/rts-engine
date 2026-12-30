import { describe, expect, test } from "vitest";
import { emerging, tallness } from "./emerging.ts";
import { loadGeometry } from "./testing.ts";

const MODELS = ["creature", "brood_carrier", "breaker"];

describe("whoever comes up out of the ground", () => {
  test.each([...MODELS, "slinger", "delver"])("cannot be seen at first: %s", async (model) => {
    const geometry = await loadGeometry(model);
    const top = Math.max(...geometry.getAttribute("position").array.filter((_, i) => i % 3 === 1));
    const { deep } = emerging(tallness(geometry));
    expect(deep).toBeGreaterThan(top);
    expect(deep).toBeLessThan(top + 0.3);
  });

  test("takes longer if it is large, but nobody waits for it", async () => {
    const seconds: number[] = [];
    for (const model of MODELS) {
      const { deep, rate } = emerging(tallness(await loadGeometry(model)));
      seconds.push(deep / rate);
    }
    const [small = 0, ...large] = seconds;
    expect(small).toBeGreaterThan(0.9);
    expect(small).toBeLessThan(1.3);
    for (const long of large) {
      expect(long).toBeGreaterThan(1.25 * small);
      expect(long).toBeLessThan(2.2);
    }
  });
});
