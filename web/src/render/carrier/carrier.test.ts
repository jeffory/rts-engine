import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import type { Situation } from "../figures.ts";
import { NUMBERS_PER_BONE } from "../joints.ts";
import { bent, loadGeometry, stretched, thinned } from "../testing.ts";
import { bend, Carrier, type Pose, SITS_SECONDS, STILL_AFTER } from "./carrier.ts";
import { BODY, BONES, FOOT, giveJoints, HOMES, LEG_PARTS, LEGS, SAC } from "./rig.ts";

const FRAME = 1 / 60;
/** Its speed in the data, in metres per second. */
const PACE = 3.3;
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
type Ground = (right: number, ahead: number) => number;

let whole: THREE.BufferGeometry;
let geometry: THREE.BufferGeometry;
let sparse: THREE.BufferGeometry;
beforeAll(async () => {
  whole = await loadGeometry("brood_carrier");
  giveJoints(whole);
  geometry = thinned(whole, ({ y }, i) => y < 0.2 || (y > 1.3 && y < 1.45) || i % 6 === 0);
  sparse = thinned(whole, (_, i) => i % 25 === 0);
});

function bonesIn(pose: Pose, ground: Ground = () => 0): Float32Array {
  const bones = new Float32Array(BONES * NUMBERS_PER_BONE);
  bend(bones, 0, pose, ground);
  return bones;
}
type Point = { bone: number; x: number; y: number; z: number };
const points = (pose: Pose, ground?: Ground): Point[] => bent(geometry, bonesIn(pose, ground));
const lowest = (all: Point[]) => Math.min(...all.map(({ y }) => y));
const highest = (all: Point[]) => Math.max(...all.map(({ y }) => y));
const footOf = (all: Point[], leg: number) =>
  all.filter(({ bone }) => bone === LEGS + LEG_PARTS * leg + FOOT);

function moved(a: Pose, b: Pose): number {
  const [from, to] = [bent(sparse, bonesIn(a)), bent(sparse, bonesIn(b))];
  return Math.max(
    ...from.map(({ x, y, z }, i) => {
      const { x: x2, y: y2, z: z2 } = to[i] as Point;
      return Math.hypot(x2 - x, y2 - y, z2 - z);
    }),
  );
}

function live(
  carrier: Carrier,
  seconds: number,
  speed = 0,
  around: Partial<Situation> = {},
): Pose[] {
  const seen: Pose[] = [];
  for (let t = 0; t < seconds - 1e-9; t += FRAME) {
    carrier.advance(speed * FRAME, { ...CALM, ...around }, FRAME);
    seen.push(carrier.pose());
  }
  return seen;
}
const last = <T>(all: T[]): T => all.at(-1) as T;

describe("a brood carrier that walks", () => {
  test("keeps every foot where it is while that is down", () => {
    for (const speed of [1, PACE]) {
      const carrier = new Carrier(1);
      live(carrier, 2, speed);
      let before = carrier.pose();
      for (const pose of live(carrier, 2, speed)) {
        pose.feet.forEach(({ ahead, lift }, leg) => {
          const from = before.feet[leg];
          if (lift > 0 || !from || from.lift > 0) return;
          expect(ahead - from.ahead).toBeCloseTo(-speed * FRAME, 5);
        });
        before = pose;
      }
    }
  });

  test("stands on its feet, and nothing of it is in the ground", () => {
    for (const speed of [0, 1, PACE]) {
      const carrier = new Carrier(0);
      live(carrier, 2, speed);
      live(carrier, 1.6, speed).forEach((pose, i) => {
        if (i % 4 !== 0) return;
        const all = points(pose);
        pose.feet.forEach(({ lift }, leg) => {
          expect(Math.abs(lowest(footOf(all, leg)) - lift), `at ${speed}`).toBeLessThan(0.1);
        });
        expect(lowest(all.filter(({ bone }) => bone === BODY))).toBeGreaterThan(1);
      });
    }
  });

  test("never has more than two feet in the air, and steps slowly", () => {
    const carrier = new Carrier(0);
    live(carrier, 2, PACE);
    let steps = 0;
    let before = carrier.pose();
    for (const pose of live(carrier, 4, PACE)) {
      expect(pose.feet.filter(({ lift }) => lift > 0).length).toBeLessThan(3);
      pose.feet.forEach(({ lift }, leg) => {
        if (lift > 0 && before.feet[leg]?.lift === 0) steps++;
      });
      before = pose;
    }
    // Each foot takes less than two steps in a second.
    expect(steps / 4 / 4).toBeLessThan(1.9);
    expect(steps / 4 / 4).toBeGreaterThan(0.8);
  });

  test("turns on the spot without a foot that slides", () => {
    const carrier = new Carrier(0);
    let heading = 0;
    let before = carrier.pose();
    for (let t = 0; t < 2; t += FRAME) {
      heading += 2 * FRAME;
      carrier.advance(0, { ...CALM, heading }, FRAME);
      const pose = carrier.pose();
      pose.feet.forEach((foot, leg) => {
        const from = before.feet[leg];
        const home = HOMES[leg];
        if (!from || !home || foot.lift > 0 || from.lift > 0) return;
        const [far, was] = [Math.hypot(foot.right, foot.ahead), Math.hypot(from.right, from.ahead)];
        expect(far).toBeCloseTo(was, 5);
        expect(Math.hypot(foot.right - home.right, foot.ahead - home.ahead)).toBeLessThan(1.3);
      });
      before = pose;
    }
  });

  test("has its feet on a slope, too", () => {
    const slope: Ground = (right, ahead) => 0.25 * ahead - 0.15 * right;
    const carrier = new Carrier(0);
    live(carrier, 2, PACE, { ground: slope });
    for (const pose of live(carrier, 0.8, PACE, { ground: slope })) {
      const all = points(pose, slope).map((p) => ({ ...p, y: p.y - slope(p.x, -p.z) }));
      pose.feet.forEach(({ lift }, leg) => {
        expect(Math.abs(lowest(footOf(all, leg)) - lift)).toBeLessThan(0.12);
      });
    }
  });

  test("makes no jumps when it sets off and stops", () => {
    const carrier = new Carrier(2);
    const seen = [
      ...live(carrier, 1),
      ...live(carrier, 1.3, PACE),
      ...live(carrier, 1),
      ...live(carrier, 0.4, 1),
      ...live(carrier, 1),
    ];
    seen.slice(1).forEach((pose, i) => {
      expect(moved(seen[i] as Pose, pose), `frame ${i + 1}`).toBeLessThan(0.25);
    });
  });
});

describe("the sac of a brood carrier", () => {
  const high = (pose: Pose) => highest(points(pose).filter(({ bone }) => bone === SAC));

  test("breathes while it stands, and the feet stay where they are", () => {
    const seen = live(new Carrier(0), 8);
    const all = seen.filter((_, i) => i % 12 === 0).map(high);
    const by = Math.max(...all) - Math.min(...all);
    expect(by).toBeGreaterThan(0.04);
    expect(by).toBeLessThan(0.25);
    for (const { feet } of seen) for (const { lift } of feet) expect(lift).toBe(0);
  });

  test("wobbles on when it stops, and comes to rest", () => {
    const carrier = new Carrier(0);
    live(carrier, 3, PACE);
    const nods = live(carrier, 4).map(({ sac }) => sac.pitch);
    const early = nods.slice(0, 60);
    expect(Math.max(...early) - Math.min(...early)).toBeGreaterThan(0.05);
    const late = nods.slice(-30);
    expect(Math.max(...late) - Math.min(...late)).toBeLessThan(0.01);
  });

  test("stays the same at a low frame rate", () => {
    const carrier = new Carrier(0);
    for (let i = 0; i < 30; i++) {
      carrier.advance(PACE * 0.25, CALM, 0.25);
      const { sac } = carrier.pose();
      expect(Math.abs(sac.pitch)).toBeLessThan(0.4);
      expect(Math.abs(sac.high)).toBeLessThan(0.4);
    }
  });
});

describe("a brood carrier that sits down", () => {
  test("rests on its belly in the end, between its legs", () => {
    const carrier = new Carrier(0);
    const stood = highest(points(last(live(carrier, 1))));
    const sits = carrier.sit(CALM);
    const all = points(sits(SITS_SECONDS));
    expect(lowest(all.filter(({ bone }) => bone === BODY))).toBeLessThan(0.15);
    expect(lowest(all)).toBeGreaterThan(-0.3);
    expect(highest(all)).toBeLessThan(stood - 0.9);
    expect(SITS_SECONDS).toBeLessThan(2.5);
  });

  test("does so without a jump, also from the middle of a step", () => {
    for (const speed of [0, PACE]) {
      const carrier = new Carrier(1);
      const from = last(live(carrier, 1.4, speed));
      const sits = carrier.sit(CALM);
      expect(moved(from, sits(0))).toBeLessThan(0.02);
      for (let t = FRAME; t < SITS_SECONDS + 0.5; t += FRAME) {
        expect(moved(sits(t - FRAME), sits(t)), `at ${t.toFixed(2)}`).toBeLessThan(0.15);
      }
    }
  });
});

describe("a brood carrier that has sat down", () => {
  test("empties its sac into the nest, slowly", () => {
    const carrier = new Carrier(0);
    live(carrier, 1);
    const sits = carrier.sit(CALM);
    const full = highest(points(sits(SITS_SECONDS)));
    expect(highest(points(sits(SITS_SECONDS + 5)))).toBeLessThan(0.65 * full);
    for (let t = SITS_SECONDS; t < SITS_SECONDS + 6; t += FRAME) {
      expect(moved(sits(t), sits(t + FRAME)), `at ${t.toFixed(2)}`).toBeLessThan(0.03);
    }
  });
});

describe("a brood carrier that dies", () => {
  test("lies on the ground with an empty sac, and moves no more", () => {
    for (const id of [0, 1, 2, 3]) {
      const carrier = new Carrier(id);
      const stood = highest(points(last(live(carrier, 1, id % 2 === 0 ? 0 : PACE))));
      const death = carrier.die(CALM);
      for (let t = FRAME; t < STILL_AFTER; t += FRAME) {
        expect(moved(death(t - FRAME), death(t)), `${id} at ${t.toFixed(2)}`).toBeLessThan(0.3);
      }
      const all = points(death(STILL_AFTER));
      expect(lowest(all), `number ${id}`).toBeGreaterThan(-0.4);
      expect(highest(all), `number ${id}`).toBeLessThan(0.62 * stood);
      expect(death(STILL_AFTER)).toEqual(death(STILL_AFTER + 5));
    }
  });
});

describe("the skin of a brood carrier", () => {
  test("does not tear, whatever it does", () => {
    const carrier = new Carrier(0);
    const walks = live(carrier, 2.2, PACE).filter((_, i) => i > 60 && i % 6 === 0);
    const [sits, dies] = [carrier.sit(CALM), carrier.die(CALM)];
    const poses = [...walks, sits(0.5), sits(SITS_SECONDS), dies(0.5), dies(STILL_AFTER)];
    poses.forEach((pose, i) => {
      expect(stretched(whole, bonesIn(pose)), `pose ${i}`).toBeLessThan(0.75);
    });
  });
});
