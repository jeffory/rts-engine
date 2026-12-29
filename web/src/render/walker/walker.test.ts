import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import type { Situation } from "../figures.ts";
import { NUMBERS_PER_BONE, type Spot } from "../joints.ts";
import { bent, carry, loadShapes, thinned } from "../testing.ts";
import { joined } from "../vehicle/machines.ts";
import { BONES, boneOf, CAB, FOOT, GUN, HAMMER, HULL, LEGS, MUZZLE, SOLES, TIP } from "./rig.ts";
import { bend, IMPACT_SECONDS, type Pose, STILL_AFTER, Walker } from "./walker.ts";

const FRAME = 1 / 60;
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
const CLOSE = { prey: 3.2 };
type Ground = (right: number, ahead: number) => number;

let geometry: THREE.BufferGeometry;
/** Enough of it to see how far each part goes, for tests with many poses. */
let rough: THREE.BufferGeometry;
beforeAll(async () => {
  const whole = joined(boneOf, await loadShapes("walker"));
  geometry = thinned(whole, ({ y }, i) => y < 0.1 || i % 4 === 0);
  rough = thinned(whole, (_, i) => i % 20 === 0);
});

function bonesIn(pose: Pose, ground: Ground = () => 0): Float32Array {
  const bones = new Float32Array(BONES * NUMBERS_PER_BONE);
  bend(bones, 0, pose, ground);
  return bones;
}
type Point = { bone: number; x: number; y: number; z: number };
const points = (pose: Pose, ground?: Ground): Point[] => bent(geometry, bonesIn(pose, ground));
function moved(a: Pose, b: Pose): number {
  const [from, to] = [bent(rough, bonesIn(a)), bent(rough, bonesIn(b))];
  return Math.max(
    ...from.map(({ x, y, z }, i) => {
      const { x: x2, y: y2, z: z2 } = to[i] as Point;
      return Math.hypot(x2 - x, y2 - y, z2 - z);
    }),
  );
}
const lowest = (all: Point[]) => Math.min(...all.map(({ y }) => y));
const highest = (all: Point[]) => Math.max(...all.map(({ y }) => y));
const of = (all: Point[], wanted: number) => all.filter(({ bone }) => bone === wanted);
const tipOf = (pose: Pose): Spot => carry(bonesIn(pose), HAMMER, TIP);

/** Goes straight ahead, and is seen in every frame. */
function live(one: Walker, seconds: number, speed = 0, around: Partial<Situation> = {}): Pose[] {
  const seen: Pose[] = [];
  for (let t = 0; t < seconds - 1e-9; t += FRAME) {
    one.advance(speed * FRAME, { ...CALM, ...around }, FRAME);
    seen.push(one.pose());
  }
  return seen;
}
const last = (poses: Pose[]) => poses.at(-1) as Pose;

describe("a walker on level ground", () => {
  test("stands on four flat feet, with its hammer in front of the cab", () => {
    for (const id of [0, 1, 2, 3]) {
      const pose = last(live(new Walker(id), 2));
      const all = points(pose);
      expect(lowest(all)).toBeGreaterThan(-0.03);
      for (const leg of [0, 1, 2, 3]) {
        expect(Math.abs(lowest(of(all, LEGS + 3 * leg + FOOT)) - 0.05), `leg ${leg}`).toBeLessThan(
          0.05,
        );
      }
      const [, high, back] = tipOf(pose);
      expect(high).toBeGreaterThan(1.2);
      expect(high).toBeLessThan(2.6);
      expect(-back).toBeGreaterThan(2);
      expect(highest(all)).toBeGreaterThan(4);
      expect(highest(all)).toBeLessThan(5);
    }
  });

  test("does not slide: what is down stays where it is in the world", () => {
    for (const speed of [1, 2.5, 4]) {
      const one = new Walker(0);
      live(one, 3, speed);
      const seen = live(one, 3, speed).map((pose) => {
        const bones = bonesIn(pose);
        return SOLES.map(({ right, ahead }, leg) => {
          const [x, y, z] = carry(bones, LEGS + 3 * leg + FOOT, [right, 0, -ahead]);
          const lift = pose.feet[leg]?.lift ?? 0;
          expect(Math.abs(y - lift), `leg ${leg} at ${speed}`).toBeLessThan(0.03);
          return { right: x, ahead: -z, down: lift === 0 };
        });
      });
      let compared = 0;
      for (let i = 1; i < seen.length; i++) {
        for (const leg of [0, 1, 2, 3]) {
          const [a, b] = [seen[i - 1]?.[leg], seen[i]?.[leg]];
          if (!a?.down || !b?.down) continue;
          compared++;
          const slid = Math.hypot(b.right - a.right, b.ahead + speed * FRAME - a.ahead);
          expect(slid, `leg ${leg} at ${speed}`).toBeLessThan(0.01);
        }
      }
      expect(compared).toBeGreaterThan(200);
    }
  });

  test("lifts its feet high over what lies in the way, and always stands on two of them", () => {
    for (const speed of [1, 4]) {
      const one = new Walker(0);
      live(one, 3, speed);
      const seen = live(one, 4, speed);
      const lifts = seen.flatMap(({ feet }) => feet.map(({ lift }) => lift));
      expect(Math.max(...lifts)).toBeGreaterThan(0.7);
      for (const { feet } of seen) {
        expect(feet.filter(({ lift }) => lift > 0).length).toBeLessThan(speed > 2 ? 3 : 2);
      }
      const steps = seen.filter(
        ({ feet }, i) => feet[0]?.lift === 0 && (seen[i - 1]?.feet[0]?.lift ?? 0) > 0,
      );
      expect((speed * 4) / steps.length, `at ${speed}`).toBeGreaterThan(1.3);
    }
  });

  test("turns on the spot by steps", () => {
    const one = new Walker(0);
    let heading = 0;
    let lifted = 0;
    for (let i = 0; i < 180; i++) {
      heading += 0.6 * FRAME;
      one.advance(0, { ...CALM, heading, aim: heading }, FRAME);
      const { feet } = one.pose();
      lifted += feet.filter(({ lift }) => lift > 0).length;
      for (const { turn } of feet) expect(Math.abs(turn)).toBeLessThan(0.9);
    }
    expect(lifted).toBeGreaterThan(60);
  });

  test("shakes as its feet come down", () => {
    const one = new Walker(0);
    live(one, 2, 3);
    const seen = live(one, 3, 3);
    const range = (all: number[]) => Math.max(...all) - Math.min(...all);
    expect(range(seen.map(({ up }) => up))).toBeGreaterThan(0.03);
    expect(range(seen.map(({ up }) => up))).toBeLessThan(0.3);
    expect(range(seen.map(({ arm }) => arm.points))).toBeGreaterThan(0.05);
    expect(range(seen.map(({ arm }) => arm.points))).toBeLessThan(0.8);
  });

  test("keeps clear of its own legs with the hammer", () => {
    const one = new Walker(0);
    for (const pose of [...live(one, 2, 4), ...live(one, 1, 0, CLOSE)]) {
      const bones = bonesIn(pose);
      const [x, , z] = carry(bones, HAMMER, TIP);
      for (const leg of [0, 1]) {
        const { right, ahead } = SOLES[leg] ?? { right: 0, ahead: 0 };
        const foot = carry(bones, LEGS + 3 * leg + FOOT, [right, 0, -ahead]);
        expect(Math.hypot(foot[0] - x, foot[2] - z)).toBeGreaterThan(0.8);
      }
    }
  });
});

describe("the cab and the gun of a walker", () => {
  test("the gun points where it shoots at once, and the cab comes after it", () => {
    const one = new Walker(0);
    live(one, 1);
    const first = last(live(one, 0.1, 0, { aim: 1.2 }));
    expect(first.gun).toBeCloseTo(1.2);
    expect(first.cab).toBeLessThan(0.5);
    const later = last(live(one, 1.5, 0, { aim: 1.2 }));
    expect(later.cab).toBeCloseTo(1.2);
    const [x, , z] = carry(bonesIn(later), GUN, MUZZLE);
    const mount = carry(bonesIn(later), CAB, [0, 3.6, 0.85]);
    expect(Math.atan2(x - mount[0], mount[2] - z)).toBeCloseTo(1.2, 1);
  });

  test("a shot throws the gun back, and nothing else", () => {
    const one = new Walker(0);
    live(one, 1);
    one.fire(0.3);
    const pose = last(live(one, 0.05));
    expect(pose.recoil).toBeGreaterThan(0.5);
    expect(one.doing).toBe("stand");
    expect(last(live(one, 1)).recoil).toBe(0);
  });

  test("the cab keeps its direction while the hull turns below it", () => {
    const one = new Walker(0);
    live(one, 1);
    let heading = 0;
    for (let i = 0; i < 60; i++) {
      heading += 0.5 * FRAME;
      one.advance(0, { ...CALM, heading, aim: 0 }, FRAME);
      expect(Math.abs(heading + one.pose().cab)).toBeLessThan(0.02);
    }
  });
});

describe("the blow of a walker", () => {
  const ready = (id = 0) => {
    const one = new Walker(id);
    live(one, 2, 0, CLOSE);
    return one;
  };

  test("is raised while an enemy is close, and lowered if nobody comes", () => {
    const one = new Walker(0);
    const calm = tipOf(last(live(one, 1)));
    const high = last(live(one, 1.5, 0, CLOSE));
    expect(one.doing).toBe("raise");
    expect(tipOf(high)[1]).toBeGreaterThan(calm[1] + 2);
    expect(highest(points(high))).toBeGreaterThan(5);
    live(one, 2);
    expect(one.doing).toBe("stand");
  });

  test("is raised on the last metres of the way there", () => {
    const one = new Walker(0);
    live(one, 2, 4);
    let prey = 12;
    while (prey > 4) {
      prey -= 4 * FRAME;
      live(one, FRAME, 4, { prey });
    }
    expect(tipOf(one.pose())[1]).toBeGreaterThan(3.2);
  });

  test("lands with its point on what it strikes, just after the harm is done", () => {
    for (const { away, high } of [
      { away: 3.2, high: 0.15 },
      { away: 4, high: 0.15 },
      { away: 3.6, high: 1.6 },
    ]) {
      for (const bearing of [0, 0.5, -0.9]) {
        const one = ready();
        one.fire(bearing, { away, high });
        const [landing] = one.landing;
        const before = last(live(one, IMPACT_SECONDS / 3, 0, CLOSE));
        expect(tipOf(before)[1]).toBeGreaterThan(high + 0.5);
        const pose = last(live(one, IMPACT_SECONDS, 0, CLOSE));
        const [x, y, z] = tipOf(pose);
        const label = `${away} m away and ${high} high towards ${bearing}`;
        expect(Math.abs(y - high), label).toBeLessThan(0.3);
        expect(
          Math.hypot(x - (landing?.right ?? 9), -z - (landing?.ahead ?? 9)),
          label,
        ).toBeLessThan(0.45);
        expect(Math.atan2(x, -z)).toBeCloseTo(bearing, 0);
        expect(landing?.high).toBe(high);
        expect(one.doing).toBe("strike");
      }
    }
  });

  test("comes down soon even if nobody saw it coming", () => {
    const one = new Walker(0);
    live(one, 1);
    one.fire(0.4, { away: 3.4, high: 0.15 });
    const seen = live(one, 0.4).map((pose) => tipOf(pose)[1]);
    expect(Math.max(...seen)).toBeGreaterThan(3);
    expect(Math.min(...seen.slice(-8))).toBeLessThan(0.5);
  });

  test("is raised again while there is somebody left, and it presses the body down", () => {
    const one = ready();
    const before = one.pose().up;
    one.fire(0, { away: 3.4, high: 0.15 });
    const ups = live(one, 0.5, 0, CLOSE).map(({ up }) => up);
    expect(Math.min(...ups)).toBeLessThan(before - 0.15);
    live(one, 2.4, 0, CLOSE);
    expect(one.doing).toBe("raise");
    expect(tipOf(one.pose())[1]).toBeGreaterThan(4);
  });

  test("moves without a jump, but for the hammer that falls", () => {
    const one = ready();
    let before = one.pose();
    const step = (pose: Pose, most: number) => {
      expect(moved(before, pose)).toBeLessThan(most);
      before = pose;
    };
    one.fire(0.3, { away: 3.4, high: 0.15 });
    for (const pose of live(one, IMPACT_SECONDS + FRAME, 0, CLOSE)) step(pose, 2.4);
    for (const pose of live(one, 4, 0, CLOSE)) step(pose, 0.25);
    for (const pose of live(one, 2, 4)) step(pose, 0.25);
    for (const pose of live(one, 2)) step(pose, 0.25);
  });
});

describe("the wreck of a walker", () => {
  test("lies on the ground, and its hammer in front of it", () => {
    for (const id of [0, 1, 2, 3]) {
      const one = new Walker(id);
      live(one, 1, 3);
      const wreck = one.die(CALM);
      const all = points(wreck(STILL_AFTER));
      expect(lowest(of(all, HULL)), `${id}`).toBeLessThan(0.25);
      expect(lowest(of(all, HULL)), `${id}`).toBeGreaterThan(-0.25);
      expect(lowest(of(all, HAMMER)), `${id}`).toBeLessThan(0.45);
      expect(lowest(all), `${id}`).toBeGreaterThan(-0.5);
      expect(moved(wreck(STILL_AFTER), wreck(STILL_AFTER + 1))).toBeLessThan(1e-6);
    }
  });

  test("falls from how it stood, without a jump", () => {
    const one = new Walker(1);
    live(one, 1.3, 3);
    const from = one.pose();
    const wreck = one.die(CALM);
    expect(moved(from, wreck(0))).toBeLessThan(1e-6);
    let before = from;
    for (let t = FRAME; t < STILL_AFTER; t += FRAME) {
      expect(moved(before, wreck(t))).toBeLessThan(0.3);
      before = wreck(t);
    }
  });
});
