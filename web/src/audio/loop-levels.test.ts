import { describe, expect, test } from "vitest";
import { LOOPS } from "./catalogue.ts";
import { LoopLevels } from "./loop-levels.ts";

const heard = (gain: number, pan = 0) => ({ gain, pan });

/** Adds the same thing some times over and gives what comes out. */
function levels(add: (to: LoopLevels) => void) {
  const made = new LoopLevels();
  made.begin();
  add(made);
  made.end();
  return made.of("engine-heavy");
}
const power = ({ left, right }: { left: number; right: number }) => Math.hypot(left, right);

describe("LoopLevels", () => {
  test("nobody there, nothing heard", () => {
    expect(power(levels(() => {}))).toBe(0);
  });

  test("two tanks are louder than one, but not twice as loud, and ten do not drown the battle", () => {
    const some = (count: number) =>
      power(
        levels((to) => {
          for (let i = 0; i < count; i++) to.add("engine-heavy", heard(0.5), 5);
        }),
      );
    expect(some(2) / some(1)).toBeGreaterThan(1.2);
    expect(some(2) / some(1)).toBeLessThan(1.5);
    expect(some(200)).toBeLessThanOrEqual(LOOPS["engine-heavy"].level * 1.001);
  });

  test("it comes from where they are", () => {
    const { left, right } = levels((to) => to.add("engine-heavy", heard(1, -0.7), 5));
    expect(left).toBeGreaterThan(2 * right);
  });

  test("a standing vehicle idles: quieter and lower", () => {
    const [idle, driving] = [0, 5].map((speed) => ({
      ...levels((to) => to.add("engine-heavy", heard(1), speed)),
    }));
    if (!idle || !driving) throw new Error("both are there");
    expect(power(idle)).toBeGreaterThan(0);
    expect(power(idle)).toBeLessThan(power(driving) / 1.5);
    expect(idle.rate).toBeLessThan(driving.rate);
  });

  test("each frame starts from nothing", () => {
    const made = new LoopLevels();
    for (let i = 0; i < 2; i++) {
      made.begin();
      if (i === 0) made.add("scuttle", heard(1), 7);
      made.end();
    }
    expect(power(made.of("scuttle"))).toBe(0);
  });
});
