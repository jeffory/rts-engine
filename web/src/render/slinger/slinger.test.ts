import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import type { Situation } from "../figures.ts";
import { NUMBERS_PER_BONE, type Spot } from "../joints.ts";
import { bent, carry, loadGeometry, stretched, thinned } from "../testing.ts";
import { BODY, BONES, giveJoints, LANCE, LEG_BONES, LEGS, SEAT, SPIKE, TAIL, TIP } from "./rig.ts";
import { bend, type Pose, RELEASE_SECONDS, Slinger, STILL_AFTER } from "./slinger.ts";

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
/** Seconds from one throw to the next, by its weapon. */
const EVERY = 4;
type Ground = (right: number, ahead: number) => number;

let whole: THREE.BufferGeometry;
let sparse: THREE.BufferGeometry;
beforeAll(async () => {
  whole = await loadGeometry("slinger");
  giveJoints(whole);
  sparse = thinned(whole, ({ y }, i) => y < 0.1 || i % 5 === 0);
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
  const far = from.map(({ bone, x, y, z }, i) => {
    const { x: x2, y: y2, z: z2 } = to[i] as Point;
    // The lance is there or not.
    return bone === LANCE ? 0 : Math.hypot(x2 - x, y2 - y, z2 - z);
  });
  return Math.max(...far);
}
const lowest = (all: Point[]) => Math.min(...all.map(({ y }) => y));
const highest = (all: Point[]) => Math.max(...all.map(({ y }) => y));

/** Goes straight ahead, and is seen in every frame. */
function live(one: Slinger, seconds: number, speed = 0, around: Partial<Situation> = {}): Pose[] {
  const seen: Pose[] = [];
  for (let t = 0; t < seconds - 1e-9; t += FRAME) {
    one.advance(speed * FRAME, { ...CALM, ...around }, FRAME);
    seen.push(one.pose());
  }
  return seen;
}
const last = (poses: Pose[]) => poses.at(-1) as Pose;
const FOES = { prey: 40 };

/** Where the lance is: its seat, and the way to its tip. */
function lanceIn(pose: Pose): { seat: Spot; way: Spot } {
  const bones = bonesIn({ ...pose, lance: 1 });
  const [seat, tip] = [carry(bones, LANCE, SEAT), carry(bones, LANCE, TIP)];
  const way = tip.map((v, k) => v - (seat[k] ?? 0));
  const long = Math.hypot(...way);
  return { seat, way: way.map((v) => v / long) as unknown as Spot };
}

describe("a slinger on level ground", () => {
  test("stands on its four points, with its tail over its back", () => {
    for (const id of [0, 1, 2, 3]) {
      const all = points(last(live(new Slinger(id), 2)));
      expect(lowest(all)).toBeGreaterThan(-0.05);
      LEG_BONES.forEach((_, leg) => {
        const mine = all.filter(({ bone }) => bone === LEGS + 2 * leg + SPIKE);
        expect(Math.abs(lowest(mine)), `leg ${leg}`).toBeLessThan(0.04);
      });
      expect(highest(all)).toBeGreaterThan(3.3);
      expect(highest(all)).toBeLessThan(4.2);
    }
  });

  test("sways with its tail, and more towards the end of it", () => {
    const seen = live(new Slinger(0), 10);
    const range = (of: (pose: Pose) => number) => {
      const all = seen.map(of);
      return Math.max(...all) - Math.min(...all);
    };
    expect(range((pose) => lanceIn(pose).seat[0])).toBeGreaterThan(0.2);
    expect(range((pose) => lanceIn(pose).seat[0])).toBeLessThan(1.2);
    expect(range((pose) => carry(bonesIn(pose), BODY, [0, 2, -1])[0])).toBeLessThan(0.1);
  });

  test("does not slide: what is down stays where it is in the world", () => {
    for (const speed of [1, 3, 6]) {
      const one = new Slinger(0);
      live(one, 2, speed);
      const seen = live(one, 2, speed).map((pose) => {
        const bones = bonesIn(pose);
        return LEG_BONES.map(({ end }, leg) => {
          const [right, high, back] = carry(bones, LEGS + 2 * leg + SPIKE, [end.x, end.y, end.z]);
          const lift = pose.feet[leg]?.lift ?? 0;
          expect(Math.abs(high - lift), `leg ${leg} at ${speed}`).toBeLessThan(0.05);
          return { right, ahead: -back, down: lift === 0 };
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
      expect(compared).toBeGreaterThan(100);
    }
  });

  test("lifts its feet well off the ground", () => {
    const one = new Slinger(0);
    live(one, 2, 4);
    const lifts = live(one, 2, 4).map(({ feet }) => Math.max(...feet.map(({ lift }) => lift)));
    expect(Math.max(...lifts)).toBeGreaterThan(0.35);
  });

  test("moves without a jump, whatever it does", () => {
    const one = new Slinger(1);
    const acts: [number, number, Partial<Situation>][] = [
      [1, 0, {}],
      [1.5, 5, {}],
      [1, 0, FOES],
      [1, 3, FOES],
      [1, 0, {}],
    ];
    let before = one.pose();
    for (const [seconds, speed, around] of acts) {
      for (const pose of live(one, seconds, speed, around)) {
        expect(moved(before, pose)).toBeLessThan(0.45);
        before = pose;
      }
    }
  });

  test("keeps its feet on a slope and on uneven ground", () => {
    const slope: Ground = (right, ahead) => 0.3 * ahead - 0.15 * right;
    const one = new Slinger(0);
    live(one, 1, 3, { ground: slope });
    for (const pose of live(one, 1, 3, { ground: slope })) {
      const bones = bonesIn(pose, slope);
      LEG_BONES.forEach(({ end }, leg) => {
        const [x, y, z] = carry(bones, LEGS + 2 * leg + SPIKE, [end.x, end.y, end.z]);
        const lift = pose.feet[leg]?.lift ?? 0;
        expect(Math.abs(y - slope(x, -z) - lift), `leg ${leg}`).toBeLessThan(0.12);
      });
    }
  });

  test("is not torn anywhere", () => {
    const one = new Slinger(2);
    const poses = [...live(one, 1, 5), ...live(one, 1.2, 0, FOES)];
    one.fire(0.3);
    poses.push(...live(one, 1, 0, FOES));
    const whole12 = poses.filter((_, i) => i % 12 === 0);
    for (const pose of whole12) expect(stretched(whole, bonesIn(pose))).toBeLessThan(0.46);
  });
});

describe("the throw of a slinger", () => {
  const ready = (id = 0) => {
    const one = new Slinger(id);
    live(one, 2, 0, FOES);
    return one;
  };
  /** What it looks like so many seconds after it threw. */
  function since(one: Slinger, seconds: number, bearing = 0): Pose {
    one.fire(bearing);
    return last(live(one, seconds, 0, FOES));
  }

  test("is ready while an enemy is within its reach, and it stands", () => {
    const one = new Slinger(0);
    const calm = lanceIn(last(live(one, 1)));
    const drawn = lanceIn(last(live(one, 1.5, 0, FOES)));
    expect(one.doing).toBe("draw");
    // Back from where it was, with the point ahead.
    expect(drawn.seat[2]).toBeGreaterThan(calm.seat[2] + 0.8);
    expect(drawn.way[2]).toBeLessThan(-0.9);
    live(one, 1.5);
    expect(one.doing).toBe("stand");
    live(one, 1, 4, FOES);
    expect(one.doing).toBe("walk");
  });

  test("whips forward, and the lance leaves while it points ahead", () => {
    for (const id of [0, 1, 2, 3]) {
      const drawn = lanceIn(ready(id).pose());
      const one = ready(id);
      const before = since(one, RELEASE_SECONDS - FRAME);
      expect(before.lance).toBe(1);
      const { seat, way } = lanceIn(before);
      expect(drawn.seat[2] - seat[2]).toBeGreaterThan(0.6);
      expect(way[2]).toBeLessThan(-0.95);
      expect(Math.abs(way[1])).toBeLessThan(0.3);
      expect(last(live(one, 3 * FRAME, 0, FOES)).lance).toBe(0);
      expect(one.doing).toBe("throw");
    }
  });

  test("leaves from where the lance was", () => {
    for (const bearing of [0, 0.4, -0.4]) {
      const one = ready();
      const { seat } = lanceIn(since(one, RELEASE_SECONDS, bearing));
      const from = one.throws;
      expect(from).toBeDefined();
      if (!from) return;
      const off = [from.right - seat[0], from.high - seat[1], -from.ahead - seat[2]];
      expect(Math.hypot(...off), `towards ${bearing}`).toBeLessThan(0.35);
    }
  });

  test("points at whoever is not straight ahead", () => {
    for (const bearing of [0.5, -0.5]) {
      const { way } = lanceIn(since(ready(), RELEASE_SECONDS, bearing));
      expect(Math.atan2(way[0], -way[2])).toBeCloseTo(bearing, 0);
      expect(Math.sign(way[0])).toBe(Math.sign(bearing));
    }
  });

  test("is as quick for one that was not ready", () => {
    const one = new Slinger(0);
    live(one, 1);
    one.fire(0);
    const seen = live(one, RELEASE_SECONDS + FRAME);
    expect(lanceIn(last(seen)).way[2]).toBeLessThan(-0.9);
    expect(last(seen).lance).toBe(0);
  });

  test("is there again in time for the next, and grows until then", () => {
    const one = ready();
    one.fire(0);
    const sizes = live(one, EVERY, 0, FOES).map(({ lance }) => lance);
    expect(sizes.at(-1)).toBe(1);
    const from = sizes.indexOf(0);
    for (let i = from + 1; i < sizes.length; i++) {
      expect(sizes[i]).toBeGreaterThanOrEqual(sizes[i - 1] as number);
    }
    expect(sizes.filter((size) => size > 0 && size < 1).length * FRAME).toBeGreaterThan(1);
    expect(one.doing).toBe("draw");
  });
});

describe("the death of a slinger", () => {
  test("ends on the ground, with nothing far below it", () => {
    for (const id of [0, 1, 2, 3]) {
      const one = new Slinger(id);
      live(one, 1, 3);
      const death = one.die(CALM);
      const all = points(death(STILL_AFTER));
      expect(highest(all), `${id}`).toBeLessThan(1.5);
      expect(lowest(all), `${id}`).toBeGreaterThan(-0.3);
      const body = all.filter(({ bone }) => bone === BODY);
      expect(lowest(body), `${id}`).toBeLessThan(0.1);
      expect(moved(death(STILL_AFTER), death(STILL_AFTER + 1))).toBeLessThan(1e-6);
    }
  });

  test("begins as it was, and goes on without a jump", () => {
    const one = new Slinger(1);
    live(one, 1, 3);
    const from = one.pose();
    const death = one.die(CALM);
    expect(moved(from, death(0))).toBeLessThan(1e-6);
    let before = from;
    for (let t = FRAME; t < STILL_AFTER; t += FRAME) {
      expect(moved(before, death(t)), `${t}`).toBeLessThan(0.45);
      before = death(t);
    }
  });

  test("leaves its tail on the ground, also in the crater of what killed it", () => {
    const [dug, wide] = [1.3, 3.2];
    const crater: Ground = (right, ahead) => {
      const out = Math.min(1, Math.hypot(right, ahead) / wide);
      return dug * out * out * (3 - 2 * out);
    };
    for (const ground of [crater, CALM.ground]) {
      for (const id of [0, 1, 2, 3]) {
        const one = new Slinger(id);
        live(one, 1, 3);
        const death = one.die({ ...CALM, ground });
        const all = points(death(STILL_AFTER), ground).filter(
          ({ bone }) => bone > TAIL + 2 && bone < LANCE,
        );
        const off = all.map(({ x, y, z }) => y - ground(x, -z));
        expect(Math.min(...off), `${id}`).toBeGreaterThan(-0.2);
        expect(Math.max(...off), `${id}`).toBeLessThan(0.75);
      }
    }
  });

  test("is not torn, and follows the ground", () => {
    const slope: Ground = (right, ahead) => 0.3 * ahead + 0.1 * right;
    for (const id of [0, 1, 2, 3]) {
      const death = new Slinger(id).die({ ...CALM, ground: slope });
      expect(stretched(whole, bonesIn(death(STILL_AFTER), slope))).toBeLessThan(0.6);
      const off = points(death(STILL_AFTER), slope).map(({ x, y, z }) => y - slope(x, -z));
      expect(Math.min(...off)).toBeGreaterThan(-0.5);
      expect(Math.max(...off)).toBeLessThan(1.7);
    }
  });
});
