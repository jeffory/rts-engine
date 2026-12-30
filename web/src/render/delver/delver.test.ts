import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import type { Scoop, Situation } from "../figures.ts";
import { NUMBERS_PER_BONE } from "../joints.ts";
import { bent, carry, loadGeometry, stretched, thinned } from "../testing.ts";
import { bend, Delver, type Pose, STILL_AFTER } from "./delver.ts";
import {
  ARMS,
  BONES,
  giveJoints,
  HEAD,
  LEG_PARTS,
  LEGS,
  SHOVEL,
  SOLES,
  TAIL,
  TRUNK,
} from "./rig.ts";

const FRAME = 1 / 60;
/** Its speed in the data, in metres per second. */
const PACE = 4.5;
const CALM: Situation = {
  heading: 0,
  aim: 0,
  suppressed: false,
  pinned: false,
  working: false,
  dugIn: false,
  gun: Gun.packed,
  gunUp: 0,
  rests: false,
  ground: () => 0,
};
const BUSY = { working: true };
type Ground = (right: number, ahead: number) => number;

let whole: THREE.BufferGeometry;
let sparse: THREE.BufferGeometry;
beforeAll(async () => {
  whole = await loadGeometry("delver");
  giveJoints(whole);
  sparse = thinned(whole, ({ y }, i) => y < 0.16 || i % 6 === 0);
});

function bonesIn(pose: Pose, ground: Ground = () => 0): Float32Array {
  const bones = new Float32Array(BONES * NUMBERS_PER_BONE);
  bend(bones, 0, pose, ground);
  return bones;
}
type Point = { bone: number; x: number; y: number; z: number };
const points = (pose: Pose, ground?: Ground): Point[] => bent(sparse, bonesIn(pose, ground));
/** How far anything moves between two poses. */
function moved(a: Pose, b: Pose): number {
  const [from, to] = [points(a), points(b)];
  return Math.max(
    ...from.map(({ x, y, z }, i) => {
      const { x: x2, y: y2, z: z2 } = to[i] as Point;
      return Math.hypot(x2 - x, y2 - y, z2 - z);
    }),
  );
}
const lowest = (all: Point[]) => Math.min(...all.map(({ y }) => y));
const highest = (all: Point[]) => Math.max(...all.map(({ y }) => y));
const shovelOf = (all: Point[], side: 0 | 1) =>
  all.filter(({ bone }) => bone === ARMS[side] + SHOVEL);

/** Goes straight ahead, and is seen in every frame. */
function live(one: Delver, seconds: number, speed = 0, around: Partial<Situation> = {}): Pose[] {
  const seen: Pose[] = [];
  for (let t = 0; t < seconds - 1e-9; t += FRAME) {
    one.advance(speed * FRAME, { ...CALM, ...around }, FRAME);
    seen.push(one.pose());
  }
  return seen;
}
const last = (poses: Pose[]) => poses.at(-1) as Pose;

describe("a delver on level ground", () => {
  test("stands low on its four feet, and rests its shovels on the ground", () => {
    for (const id of [0, 1, 2, 3]) {
      const one = new Delver(id);
      const all = points(last(live(one, 2.5)));
      expect(one.doing).toBe("stand");
      expect(lowest(all)).toBeGreaterThan(-0.08);
      SOLES.forEach((_, leg) => {
        const foot = all.filter(({ bone }) => bone === LEGS + LEG_PARTS * leg + 2);
        expect(Math.abs(lowest(foot)), `leg ${leg}`).toBeLessThan(0.05);
      });
      for (const side of [0, 1] as const) {
        expect(Math.abs(lowest(shovelOf(all, side))), `shovel ${side}`).toBeLessThan(0.1);
      }
      expect(highest(all)).toBeGreaterThan(1.4);
      expect(highest(all)).toBeLessThan(1.8);
    }
  });

  test("breathes while it stands, and its feet stay where they are", () => {
    const seen = live(new Delver(0), 8).slice(60);
    const wide = seen.map((pose) => {
      const bones = bonesIn(pose);
      return carry(bones, TRUNK, [0.55, 0.9, 0.2])[0] - carry(bones, TRUNK, [-0.55, 0.9, 0.2])[0];
    });
    const by = Math.max(...wide) - Math.min(...wide);
    expect(by).toBeGreaterThan(0.03);
    expect(by).toBeLessThan(0.12);
    for (const { feet } of seen) for (const { lift } of feet) expect(lift).toBe(0);
  });

  test("does not slide: what is down stays where it is in the world", () => {
    for (const speed of [1, 3, PACE]) {
      const one = new Delver(0);
      live(one, 2, speed);
      const seen = live(one, 2, speed).map((pose) => {
        const bones = bonesIn(pose);
        return SOLES.map((sole, leg) => {
          const [right, high, back] = carry(bones, LEGS + LEG_PARTS * leg + 2, sole);
          const lift = pose.feet[leg]?.lift ?? 0;
          expect(Math.abs(high - lift), `leg ${leg} at ${speed}`).toBeLessThan(0.08);
          return { right, ahead: -back, down: lift === 0 };
        });
      });
      let [compared, stuck] = [0, 0];
      for (let i = 1; i < seen.length; i++) {
        for (const leg of [0, 1, 2, 3]) {
          const [a, b] = [seen[i - 1]?.[leg], seen[i]?.[leg]];
          if (!a?.down || !b?.down) continue;
          compared++;
          const slid = Math.hypot(b.right - a.right, b.ahead + speed * FRAME - a.ahead);
          expect(slid, `leg ${leg} at ${speed}`).toBeLessThan(0.06);
          if (slid < 0.01) stuck++;
        }
      }
      expect(compared).toBeGreaterThan(100);
      expect(stuck / compared, `at ${speed}`).toBeGreaterThan(0.9);
    }
  });

  test("carries its shovels in front of it while it walks", () => {
    const one = new Delver(0);
    live(one, 1.5, PACE);
    expect(one.doing).toBe("walk");
    for (const pose of live(one, 1.5, PACE).filter((_, i) => i % 4 === 0)) {
      const all = points(pose);
      for (const side of [0, 1] as const) {
        const shovel = shovelOf(all, side);
        expect(lowest(shovel)).toBeGreaterThan(0.12);
        expect(Math.max(...shovel.map(({ z }) => z))).toBeLessThan(-1.2);
      }
    }
  });

  test("moves without a jump, whatever it does", () => {
    const one = new Delver(1);
    const acts: [number, number, Partial<Situation>][] = [
      [1, 0, {}],
      [1.5, PACE, {}],
      [2.5, 0, BUSY],
      [1, 3, {}],
      [0.4, 0, BUSY],
      [1.5, 0, {}],
    ];
    let before = one.pose();
    for (const [seconds, speed, around] of acts) {
      for (const pose of live(one, seconds, speed, around)) {
        expect(moved(before, pose)).toBeLessThan(0.3);
        before = pose;
      }
    }
    // Its whole surface in each frame is a lot of work for a busy computer.
  }, 20_000);

  test("keeps its feet on a slope", () => {
    const slope: Ground = (right, ahead) => 0.3 * ahead - 0.15 * right;
    const one = new Delver(0);
    live(one, 1, 3, { ground: slope });
    for (const pose of live(one, 1, 3, { ground: slope })) {
      const bones = bonesIn(pose, slope);
      SOLES.forEach((sole, leg) => {
        const [x, y, z] = carry(bones, LEGS + LEG_PARTS * leg + 2, sole);
        const lift = pose.feet[leg]?.lift ?? 0;
        expect(Math.abs(y - slope(x, -z) - lift), `leg ${leg}`).toBeLessThan(0.12);
      });
    }
  });

  test("is not torn anywhere", () => {
    const one = new Delver(2);
    const poses = [...live(one, 1.5, PACE), ...live(one, 3, 0, BUSY), ...live(one, 1)];
    for (const pose of poses.filter((_, i) => i % 9 === 0)) {
      expect(stretched(whole, bonesIn(pose))).toBeLessThan(0.36);
    }
  });
});

describe("a delver that digs", () => {
  /** What it does for some seconds, and all the earth that it throws. */
  function dig(one: Delver, seconds: number): { poses: Pose[]; earth: (Scoop & { at: number })[] } {
    const [poses, earth]: [Pose[], (Scoop & { at: number })[]] = [[], []];
    for (let t = 0; t < seconds; t += FRAME) {
      one.advance(0, { ...CALM, ...BUSY }, FRAME);
      poses.push(one.pose());
      earth.push(...one.scoops.map((scoop) => ({ ...scoop, at: t })));
    }
    return { poses, earth };
  }

  test("puts one shovel into the ground after the other, and lifts it high", () => {
    const one = new Delver(0);
    dig(one, 1);
    expect(one.doing).toBe("dig");
    const { poses } = dig(one, 4);
    const depths = poses.map((pose) => {
      const all = points(pose);
      return ([0, 1] as const).map((side) => lowest(shovelOf(all, side)));
    });
    for (const side of [0, 1] as const) {
      const mine = depths.map((both) => both[side] ?? 0);
      expect(Math.min(...mine)).toBeLessThan(-0.12);
      expect(Math.min(...mine)).toBeGreaterThan(-0.6);
      expect(Math.max(...mine)).toBeGreaterThan(0.6);
    }
    // Never both at once.
    expect(depths.some((both) => both.every((deep) => deep < -0.1))).toBe(false);
  });

  test("throws earth to both sides in turn, and none when it does something else", () => {
    const one = new Delver(0);
    live(one, 1);
    expect(one.scoops).toEqual([]);
    const { earth } = dig(one, 6);
    const flung = earth.filter(({ way }) => Math.abs(way.right) > 1);
    expect(flung.length).toBeGreaterThan(5);
    flung.slice(1).forEach(({ right, way, at }, i) => {
      const before = flung[i];
      expect(Math.sign(right)).toBe(-Math.sign(before?.right ?? 0));
      // Away from it.
      expect(Math.sign(way.right)).toBe(Math.sign(right));
      expect(at - (before?.at ?? 0)).toBeGreaterThan(0.5);
    });
    live(one, 1, 2);
    expect(one.scoops).toEqual([]);
  });
});

describe("the death of a delver", () => {
  test("ends flat on the ground, with nothing far below it", () => {
    for (const id of [0, 1, 2, 3]) {
      const one = new Delver(id);
      live(one, 1, 3);
      const death = one.die(CALM);
      const all = points(death(STILL_AFTER));
      expect(highest(all), `${id}`).toBeLessThan(1.45);
      expect(lowest(all), `${id}`).toBeGreaterThan(-0.3);
      const body = all.filter(({ bone }) => bone <= TAIL);
      expect(lowest(body), `${id}`).toBeLessThan(0.08);
      const head = all.filter(({ bone }) => bone === HEAD);
      expect(lowest(head), `${id}`).toBeLessThan(0.2);
      expect(moved(death(STILL_AFTER), death(STILL_AFTER + 1))).toBeLessThan(1e-6);
    }
  });

  test("begins as it was, and goes on without a jump", () => {
    for (const id of [0, 1]) {
      const one = new Delver(id);
      live(one, 1, 3);
      const from = one.pose();
      const death = one.die(CALM);
      expect(moved(from, death(0))).toBeLessThan(1e-6);
      let before = from;
      for (let t = FRAME; t < STILL_AFTER; t += FRAME) {
        expect(moved(before, death(t)), `${t}`).toBeLessThan(0.3);
        before = death(t);
      }
    }
  });

  test("is not torn, and follows the ground", () => {
    const slope: Ground = (right, ahead) => 0.3 * ahead + 0.1 * right;
    for (const id of [0, 1, 2, 3]) {
      const death = new Delver(id).die({ ...CALM, ground: slope });
      expect(stretched(whole, bonesIn(death(STILL_AFTER), slope))).toBeLessThan(0.45);
      const off = points(death(STILL_AFTER), slope).map(({ x, y, z }) => y - slope(x, -z));
      expect(Math.min(...off)).toBeGreaterThan(-0.4);
      expect(Math.max(...off)).toBeLessThan(1.6);
    }
  });
});
