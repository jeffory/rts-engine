import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import type { Situation } from "../figures.ts";
import { NUMBERS_PER_BONE, type Spot } from "../joints.ts";
import { bent, bonesOf, carry, loadGeometry, stretched, thinned } from "../testing.ts";
import { BeastActor, bend, type Pose, STILL_AFTER, SWELLS_M } from "./beast.ts";
import {
  BEASTS,
  BODY,
  BONES,
  giveJoints,
  HEAD,
  type Kind,
  LEGS,
  PART,
  SHIN,
  TAIL,
  TAIL_BONES,
} from "./rig.ts";

const KINDS = ["latcher", "quillback", "burster"] as const satisfies readonly Kind[];
/** How fast each runs in the simulation, in metres per second. */
const RUNS = { latcher: 8.6, quillback: 7, burster: 8.2 };
const FRAME = 1 / 60;
const CALM: Situation = {
  ...{ heading: 0, aim: 0, suppressed: false, pinned: false, working: false, dugIn: false },
  ...{ gun: Gun.packed, gunUp: 0, rests: false, ground: () => 0 },
};
const FOES = { prey: 5 };
type Ground = (right: number, ahead: number) => number;

const whole = {} as Record<Kind, THREE.BufferGeometry>;
const sparse = {} as Record<Kind, THREE.BufferGeometry>;
beforeAll(async () => {
  for (const kind of KINDS) {
    whole[kind] = await loadGeometry(kind);
    giveJoints(whole[kind], BEASTS[kind]);
    sparse[kind] = thinned(whole[kind], ({ y }, i) => y < 0.15 || i % 4 === 0);
  }
});

function bonesIn(kind: Kind, pose: Pose, ground: Ground = () => 0): Float32Array {
  const bones = new Float32Array(BONES * NUMBERS_PER_BONE);
  bend(bones, 0, pose, { beast: BEASTS[kind], ground });
  return bones;
}
type Point = { bone: number; x: number; y: number; z: number };
const points = (kind: Kind, pose: Pose, ground?: Ground): Point[] =>
  bent(sparse[kind], bonesIn(kind, pose, ground));
/** How far anything moves between two poses. */
function moved(kind: Kind, a: Pose, b: Pose): number {
  const [from, to] = [points(kind, a), points(kind, b)];
  return Math.max(
    ...from.map(({ x, y, z }, i) => {
      const { x: x2, y: y2, z: z2 } = to[i] as Point;
      return Math.hypot(x2 - x, y2 - y, z2 - z);
    }),
  );
}
const lowest = (all: Point[]) => Math.min(...all.map(({ y }) => y));
const highest = (all: Point[]) => Math.max(...all.map(({ y }) => y));

/** Goes straight ahead, and is seen in every frame. */
function live(
  one: BeastActor,
  seconds: number,
  speed = 0,
  around: Partial<Situation> = {},
): Pose[] {
  const seen: Pose[] = [];
  for (let t = 0; t < seconds - 1e-9; t += FRAME) {
    one.advance(speed * FRAME, { ...CALM, ...around }, FRAME);
    seen.push(one.pose());
  }
  return seen;
}
const last = (poses: Pose[]) => poses.at(-1) as Pose;
const range = (all: number[]) => Math.max(...all) - Math.min(...all);

describe.each(KINDS)("the joints of a %s", (kind) => {
  test("carry every point of the surface completely", () => {
    const shares = whole[kind].getAttribute("boneShares");
    for (let i = 0; i < shares.count; i++) {
      const sum = [0, 1, 2, 3].reduce((total, k) => total + shares.getComponent(i, k), 0);
      expect(sum, `point ${i}`).toBeCloseTo(1, 5);
    }
    const used = new Set(bonesOf(whole[kind], 0.4).flatMap((bones) => [...bones]));
    const unused = Array.from({ length: BONES }, (_, bone) => bone).filter((b) => !used.has(b));
    const tail = Array.from({ length: TAIL_BONES }, (_, k) => TAIL + k);
    // Only one of them has a tail, and the skull of the quillback is part of its body.
    const without = { latcher: [PART], quillback: [HEAD, ...tail], burster: tail };
    expect(unused).toEqual(without[kind]);
  });

  test("give each foot to its own leg", () => {
    const at = whole[kind].getAttribute("position");
    const bones = bonesOf(whole[kind], 0.02);
    for (const [leg, { end }] of BEASTS[kind].legs.entries()) {
      const foot = bones.filter(
        (_, i) => at.getY(i) < 0.12 && Math.hypot(at.getX(i) - end.x, at.getZ(i) - end.z) < 0.25,
      );
      expect(foot.length, `leg ${leg}`).toBeGreaterThan(3);
      for (const its of foot) expect([...its]).toEqual([LEGS + 2 * leg + SHIN]);
    }
  });

  test("leave no surface between two legs", () => {
    const limbs = bonesOf(whole[kind], 0.3).map(
      (bones) => new Set([...bones].filter((b) => b >= LEGS).map((b) => (b - LEGS) >> 1)),
    );
    const faces = Array.from(whole[kind].getIndex()?.array ?? []);
    for (let t = 0; t < faces.length; t += 3) {
      const joined = new Set(faces.slice(t, t + 3).flatMap((i) => [...(limbs[i] ?? [])]));
      expect(joined.size, `triangle ${t / 3}`).toBeLessThan(2);
    }
  });
});

describe.each(KINDS)("a %s on level ground", (kind) => {
  const { legs } = BEASTS[kind];

  test("is there from the first moment on, before it has done anything", () => {
    for (const id of [0, 1, 2]) {
      const one = new BeastActor(id, kind);
      expect(bonesIn(kind, one.pose()).every(Number.isFinite)).toBe(true);
      expect(bonesIn(kind, last(live(one, FRAME))).every(Number.isFinite)).toBe(true);
    }
  });

  test("stands on its four feet", () => {
    for (const id of [0, 1, 2, 3]) {
      const all = points(kind, last(live(new BeastActor(id, kind), 2)));
      expect(lowest(all)).toBeGreaterThan(-0.12);
      for (const leg of legs.keys()) {
        const mine = all.filter(({ bone }) => bone === LEGS + 2 * leg + SHIN);
        expect(Math.abs(lowest(mine)), `leg ${leg}`).toBeLessThan(0.12);
      }
    }
  });

  test("does not slide: what is down stays where it is in the world", () => {
    for (const speed of [1, 4, RUNS[kind]]) {
      const one = new BeastActor(0, kind);
      live(one, 1, speed);
      const seen = live(one, 1, speed).map((pose) => {
        const bones = bonesIn(kind, pose);
        return legs.map(({ end }, leg) => {
          const at = carry(bones, LEGS + 2 * leg + SHIN, [end.x, end.y, end.z]);
          return { right: at[0], ahead: -at[2], down: pose.feet[leg]?.lift === 0 };
        });
      });
      let [compared, slid] = [0, 0];
      for (let i = 1; i < seen.length; i++) {
        for (const leg of legs.keys()) {
          const [a, b] = [seen[i - 1]?.[leg], seen[i]?.[leg]];
          if (!a?.down || !b?.down) continue;
          compared++;
          if (Math.hypot(b.right - a.right, b.ahead + speed * FRAME - a.ahead) > 0.01) slid++;
        }
      }
      expect(compared).toBeGreaterThan(40);
      // At a run a leg may let go a moment before its foot does.
      expect(slid / compared, `at ${speed}`).toBeLessThan(0.1);
    }
  });

  test("moves without a jump, whatever it does", () => {
    const one = new BeastActor(1, kind);
    const acts: [number, number, Partial<Situation>][] = [
      [0.5, 0, {}],
      [1, RUNS[kind], {}],
      [0.5, 0, FOES],
      [0.5, 3, FOES],
      [1, 0, {}],
    ];
    let before = one.pose();
    for (const [seconds, speed, around] of acts) {
      if (speed === 0) one.fire();
      for (const pose of live(one, seconds, speed, around)) {
        expect(moved(kind, before, pose)).toBeLessThan(0.5);
        before = pose;
      }
    }
  });

  test("is not torn anywhere", () => {
    const one = new BeastActor(2, kind);
    const poses = [...live(one, 1, RUNS[kind]), ...live(one, 0.6, 0, FOES)];
    one.fire();
    poses.push(...live(one, 0.6, 0, FOES));
    for (const pose of poses.filter((_, i) => i % 9 === 0)) {
      expect(stretched(whole[kind], bonesIn(kind, pose))).toBeLessThan(0.3);
    }
  });

  test("keeps its feet on a slope", () => {
    const slope: Ground = (right, ahead) => 0.3 * ahead - 0.15 * right;
    const one = new BeastActor(0, kind);
    live(one, 1, 2, { ground: slope });
    for (const pose of live(one, 1, 2, { ground: slope })) {
      const bones = bonesIn(kind, pose, slope);
      for (const [leg, { end }] of legs.entries()) {
        const [x, y, z] = carry(bones, LEGS + 2 * leg + SHIN, [end.x, end.y, end.z]);
        const lift = pose.feet[leg]?.lift ?? 0;
        expect(Math.abs(y - slope(x, -z) - lift), `leg ${leg}`).toBeLessThan(0.1);
      }
    }
  });
});

describe.each(KINDS)("the death of a %s", (kind) => {
  test("begins as it was, goes on without a jump, and ends on the ground", () => {
    for (const id of [0, 1, 2, 3, 4, 5]) {
      const one = new BeastActor(id, kind);
      live(one, 1, RUNS[kind]);
      const from = one.pose();
      const death = one.die(CALM);
      expect(moved(kind, from, death(0))).toBeLessThan(1e-6);
      let before = from;
      for (let t = FRAME; t < STILL_AFTER; t += FRAME) {
        expect(moved(kind, before, death(t)), `${id} at ${t}`).toBeLessThan(0.5);
        before = death(t);
      }
      const all = points(kind, death(STILL_AFTER));
      const body = all.filter(({ bone }) => bone === BODY || bone === PART);
      expect(lowest(body), `${id}`).toBeLessThan(0.12);
      expect(lowest(all), `${id}`).toBeGreaterThan(-0.35);
      expect(highest(all), `${id}`).toBeLessThan(highest(points(kind, from)) - 0.05);
      expect(moved(kind, death(STILL_AFTER), death(STILL_AFTER + 1))).toBeLessThan(1e-6);
      expect(stretched(whole[kind], bonesIn(kind, death(STILL_AFTER)))).toBeLessThan(0.35);
    }
  });
});

describe("what is special about each", () => {
  test("a latcher winds as it runs, and saws at what it has a hold on", () => {
    const end: Spot = [0, 0.18, 1.7];
    const tip = (pose: Pose) => carry(bonesIn("latcher", pose), TAIL + TAIL_BONES - 1, end);
    const one = new BeastActor(0, "latcher");
    expect(range(live(one, 2, RUNS.latcher).map((pose) => tip(pose)[0]))).toBeGreaterThan(0.3);
    live(one, 1);
    one.fire();
    expect(one.doing).toBe("strike");
    const snout = live(one, 0.6).map(
      (pose) => carry(bonesIn("latcher", pose), HEAD, [0, 0.2, -1.1])[0],
    );
    expect(range(snout)).toBeGreaterThan(0.12);
    live(one, 1);
    expect(one.doing).toBe("stand");
  });

  test("a quillback raises its quills for an enemy, and snaps them forward to shoot", () => {
    const top: Spot = [0, 2.4, 0.7];
    const quill = (pose: Pose) => carry(bonesIn("quillback", pose), PART, top);
    const one = new BeastActor(0, "quillback");
    const running = quill(last(live(one, 1.5, RUNS.quillback)));
    const calm = quill(last(live(one, 1.5)));
    const raised = quill(last(live(one, 1, 0, FOES)));
    one.fire();
    const shoots = Math.min(...live(one, 0.3, 0, FOES).map((pose) => quill(pose)[2]));
    expect(running[2]).toBeGreaterThan(calm[2] + 0.1);
    expect(raised[2]).toBeLessThan(calm[2] - 0.15);
    expect(shoots).toBeLessThan(raised[2] - 0.15);
  });

  test("a burster swells next to an enemy, and is empty once it is dead", () => {
    const one = new BeastActor(0, "burster");
    const calm = last(live(one, 1, 0, { prey: SWELLS_M + 1 })).swell;
    expect(last(live(one, 1, 0, { prey: SWELLS_M - 1 })).swell).toBeGreaterThan(calm + 0.07);
    expect(one.die(CALM)(STILL_AFTER).swell).toBeLessThan(0.7);
  });
});
