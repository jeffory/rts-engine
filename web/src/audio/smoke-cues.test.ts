import { describe, expect, test } from "vitest";
import type { Cloud } from "../sim/smoke.ts";
import { LOOPS } from "./catalogue.ts";
import { LoopLevels } from "./loop-levels.ts";
import { SmokeCues } from "./smoke-cues.ts";

const WIDE = 4.5;
const FRAME = 1 / 60;

/** Smoke of the player's own, which is known from before it lands until it is gone. */
const own = (radius: number, more: Partial<Cloud> = {}): Cloud => ({
  ...{ x: 30, z: 10, wide: WIDE, radius, own: true, lands: 0, left: 400, by: 7 },
  ...more,
});
/** Smoke of others, which is only known while somebody sees it. */
const theirs = (radius: number, more: Partial<Cloud> = {}): Cloud =>
  own(radius, { own: false, left: undefined, by: undefined, ...more });

function listener() {
  const said: { sound: string; x: number; z: number }[] = [];
  /** What hissed in the last frame. */
  let hisses: { x: number; z: number; level: number }[] = [];
  const cues = new SmokeCues(
    (sound, x, z) => said.push({ sound, x, z }),
    (x, z, level) => hisses.push({ x, z, level }),
  );
  const frame = (clouds: readonly Cloud[], elapsed = FRAME) => {
    hisses = [];
    cues.frame(clouds, elapsed);
    return hisses;
  };
  return {
    ...{ cues, said, frame },
    /** Goes on for a while with the same news. Returns how loud it hissed in each frame. */
    pass: (clouds: readonly Cloud[], seconds: number) =>
      Array.from({ length: Math.round(seconds * 60) }, () =>
        frame(clouds).reduce((sum, { level }) => sum + level, 0),
      ),
  };
}

describe("a cloud", () => {
  test("pops open where it lands, once, and hisses there", () => {
    const { said, pass, frame } = listener();
    pass([own(0, { lands: 5 })], 1);
    expect(said, "it is still in the air").toEqual([]);
    pass([own(0)], 0.5);
    expect(said).toEqual([{ sound: "smoke-pop", x: 30, z: 10 }]);
    expect(frame([own(2)])).toEqual([{ x: 30, z: 10, level: 1 }]);
    pass([own(WIDE)], 5);
    expect(said).toHaveLength(1);
  });

  test("pops after the thud with which it lands", () => {
    const { said, pass } = listener();
    pass([own(0)], 0.1);
    expect(said).toEqual([]);
    pass([own(0)], 0.2);
    expect(said).toHaveLength(1);
  });

  test("hisses for some seconds and gets weaker by itself, long before it is gone", () => {
    const { pass } = listener();
    const levels = pass([own(0)], 20);
    const lasts = levels.filter((level) => level > 0).length / 60;
    expect(lasts).toBeGreaterThan(5);
    expect(lasts).toBeLessThan(10);
    const loudest = levels.indexOf(1);
    for (let i = loudest + 1; i < levels.length; i++) {
      expect(levels[i]).toBeLessThanOrEqual(levels[i - 1] ?? 0);
    }
  });

  test("falls silent as soon as it is gone or out of sight", () => {
    const { pass, frame } = listener();
    expect(Math.max(...pass([own(0)], 1))).toBe(1);
    expect(frame([])).toEqual([]);
    expect(Math.max(...pass([], 5))).toBe(0);
  });

  test("stands still with the battle, and goes on where it was", () => {
    const { said, pass, frame } = listener();
    pass([own(0)], 0.1);
    for (let i = 0; i < 600; i++) expect(frame([own(0)], 0)).toEqual([]);
    expect(said).toEqual([]);
    pass([own(0)], 4);
    const [before] = frame([own(WIDE)]);
    for (let i = 0; i < 600; i++) frame([own(WIDE)], 0);
    const [after] = frame([own(WIDE)]);
    expect(before?.level).toBeGreaterThan(0);
    expect(after?.level).toBeCloseTo(before?.level ?? 0, 1);
  });

  test("goes with the speed of the battle", () => {
    const [once, fourfold] = [FRAME, 4 * FRAME].map((elapsed) => {
      const { frame } = listener();
      return Array.from({ length: 1000 }, () => frame([own(0)], elapsed).length).lastIndexOf(1);
    });
    if (!once || !fourfold) throw new Error("both hiss");
    expect(once / fourfold).toBeCloseTo(4, 0);
  });

  test("of another battle is nothing to this one", () => {
    const { cues, said, frame } = listener();
    frame([own(0)], 0.05);
    cues.clear();
    for (let i = 0; i < 300; i++) expect(frame([])).toEqual([]);
    expect(said).toEqual([]);
  });

  test("is heard again when more is laid in the same place", () => {
    const { said, pass } = listener();
    pass([own(0)], 12);
    pass([], 1);
    expect(Math.max(...pass([own(0)], 2))).toBe(1);
    expect(said).toHaveLength(2);
  });
});

describe("the player hears no more than they see", () => {
  test("smoke of others that opens before their eyes pops and hisses", () => {
    const { said, pass } = listener();
    pass([theirs(0.5)], 0.2);
    pass([theirs(1)], 0.5);
    expect(said).toEqual([{ sound: "smoke-pop", x: 30, z: 10 }]);
    expect(Math.max(...pass([theirs(1.5)], 1))).toBe(1);
  });

  test("smoke that they come upon later has popped already, and hisses only while it spreads", () => {
    const { said, pass } = listener();
    pass([theirs(3)], 0.2);
    expect(Math.max(...pass([theirs(3.5)], 1))).toBeGreaterThan(0);
    expect(said).toEqual([]);
  });

  test("smoke that already stands is silent, since nobody knows since when", () => {
    const { said, pass } = listener();
    expect(Math.max(...pass([theirs(WIDE)], 5))).toBe(0);
    expect(said).toEqual([]);
  });

  test("smoke that is about to go is not taken for some that opens", () => {
    const { said, pass } = listener();
    let loudest = 0;
    for (const radius of [1.5, 1, 0.5]) loudest += Math.max(...pass([theirs(radius)], 0.5));
    loudest += Math.max(...pass([], 1));
    expect(loudest).toBe(0);
    expect(said).toEqual([]);
  });

  test("smoke that was lost and is seen again does not begin anew", () => {
    const { said, pass } = listener();
    pass([theirs(0.5)], 0.2);
    pass([theirs(1)], 3);
    pass([], 2);
    expect(Math.max(...pass([theirs(WIDE)], 5))).toBe(0);
    expect(said).toHaveLength(1);
  });
});

test("ten clouds at once hiss hardly louder than two, and never louder than the loop may be", () => {
  const loudness = (count: number) => {
    const { frame } = listener();
    const clouds = Array.from({ length: count }, (_, i) => own(0, { x: 7 * i }));
    frame(clouds, 0.5);
    const levels = new LoopLevels();
    levels.begin();
    for (const { level } of frame(clouds)) {
      levels.add("smoke-hiss", { gain: level, pan: 0 }, 0);
    }
    levels.end();
    const { left, right } = levels.of("smoke-hiss");
    return Math.hypot(left, right);
  };
  expect(loudness(10) / loudness(2)).toBeLessThan(1.2);
  expect(loudness(10)).toBeLessThan(LOOPS["smoke-hiss"].level);
});
