import { beforeAll, describe, expect, test } from "vitest";
import type { Spot } from "../joints.ts";
import * as moves from "./moves.ts";
import type { Pose } from "./pose.ts";
import { ARM, FRONT, HIND, type Limb, RIG } from "./rig.ts";
import { Specimen } from "./testing.ts";

let body: Specimen;
beforeAll(async () => {
  body = await Specimen.catch();
});
const times = (count: number, until = 1) =>
  Array.from({ length: count }, (_, i) => (i / count) * until);
/** The six limbs it runs on, and whether each stands on the ground in a pose. */
const LEGS = [0, 1].flatMap((side) => [
  {
    limb: RIG.front[side],
    bone: (FRONT[side] ?? 0) + 2,
    stands: ({ front }: Pose) => front[side]?.lift === 0,
  },
  {
    limb: RIG.hind[side],
    bone: (HIND[side] ?? 0) + 3,
    stands: ({ hind }: Pose) => hind[side]?.lift === 0,
  },
  {
    limb: RIG.arms[side],
    bone: (ARM[side] ?? 0) + 2,
    stands: ({ arms }: Pose) => (arms[side]?.up ?? 9) < -0.029,
  },
]);
const endOf = (limb: Limb | undefined): Spot => limb?.joints.at(-1)?.toArray() ?? [9, 9, 9];

describe("running", () => {
  test("no foot slides over the ground, and no blade", () => {
    for (const speed of [1, 2.2, 5, 7.8]) {
      const stride = moves.strideAt(speed);
      for (const { limb, bone, stands } of LEGS) {
        const spots = times(240, 2).map((t) => {
          const pose = moves.run(t, speed);
          const [x, y, z] = body.joint(bone, endOf(limb), pose);
          return { down: stands(pose), x, y, z: z - t * stride };
        });
        let stood = 0;
        spots.forEach(({ down, x, y, z }, i) => {
          const next = spots[i + 1];
          if (!down || !next?.down) return;
          stood++;
          expect(Math.abs(y), `${speed} m/s, bone ${bone}, step ${i}`).toBeLessThan(0.02);
          // For each metre that the creature moves on.
          const share = Math.hypot(next.x - x, next.z - z) / (stride / 120);
          expect(share, `${speed} m/s, bone ${bone}, step ${i}`).toBeLessThan(0.05);
        });
        expect(stood, `${speed} m/s, bone ${bone}`).toBeGreaterThan(25);
      }
    }
  });

  test("some limbs of both sides are always on the ground", () => {
    for (const t of times(60)) {
      const pose = moves.run(t, 7.8);
      const down = LEGS.filter(({ limb, bone }) => body.joint(bone, endOf(limb), pose)[1] < 0.1);
      const sides = new Set(down.map(({ limb }) => Math.sign(limb?.joints[0]?.x ?? 0)));
      expect(sides.size, `at ${t}`).toBe(2);
    }
  });

  test("it leans into a turn", () => {
    const roll = (lean: number) =>
      times(20).reduce((sum, t) => sum + moves.run(t, 7.8, lean).roll, 0) / 20;
    expect(roll(1)).toBeGreaterThan(roll(0) + 0.05);
    expect(roll(-1)).toBeLessThan(roll(0) - 0.05);
  });
});

test("nothing sinks into the ground", () => {
  const start = moves.run(0.3, 7.8);
  const all: [name: string, poses: Pose[]][] = [
    ["run", times(24).map((t) => moves.run(t, 7.8))],
    ["prowl", times(24).map((t) => moves.run(t, 1.5))],
    ["wait", times(24, 12).map((t) => moves.wait(t))],
    ["threaten", times(12, 3).map((t) => moves.threaten(t))],
    ...moves.BLOWS.flatMap((blow): [string, Pose[]][] => [
      [blow, times(16, 0.6).map((t) => moves.strike(moves.threaten(t), blow, t, 1))],
      [
        `${blow} at a run`,
        times(16, 0.6).map((t) => moves.strike(moves.run(t * 4, 7.8), blow, t, 0)),
      ],
    ]),
    ...moves.DEATHS.map((way): [string, Pose[]] => [
      way,
      times(20, 3).flatMap((t) => [moves.die(start, way, t, 1), moves.die(start, way, t, -1)]),
    ]),
  ];
  for (const [name, poses] of all) {
    for (const [i, pose] of poses.entries()) {
      for (const part of ["body", "legs", "feet", "arms", "blades"] as const) {
        expect(body.low(part, pose), `${name} ${i}, ${part}`).toBeGreaterThan(-0.09);
      }
    }
  }
});

describe("a blow", () => {
  const { BLOW_SECONDS, strike } = moves;
  /** The highest and the lowest that a tip gets, how far out, and when it comes down. */
  function swing(blow: moves.Blow, side: 0 | 1) {
    const from = moves.threaten(0);
    const way = times(60, BLOW_SECONDS).map((t) => {
      const [, y, z] = body.joint(
        (ARM[side] ?? 0) + 2,
        endOf(RIG.arms[side]),
        strike(from, blow, t, 1),
      );
      return { t, y, ahead: -z };
    });
    const high = way.reduce((a, b) => (b.y > a.y ? b : a));
    const low = way.reduce((a, b) => (b.y < a.y ? b : a));
    const far = Math.max(...way.map(({ ahead }) => ahead));
    const lands = way.find(({ t, y }) => t > high.t && y < 0.8)?.t ?? 9;
    return { high, low, far, lands };
  }

  test("goes up, and then down into whoever is in front", () => {
    const { high, low, far, lands } = swing("left", 0);
    expect(high.y).toBeGreaterThan(1.9);
    expect(low.y).toBeLessThan(0.4);
    expect(far).toBeGreaterThan(2);
    // The simulation has counted the hit already.
    expect(lands).toBeLessThan(0.2);
  });

  test("uses the blade it says, or both", () => {
    expect(swing("left", 1).low.y).toBeGreaterThan(0.8);
    expect(swing("right", 0).low.y).toBeGreaterThan(0.8);
    expect(swing("right", 1).low.y).toBeLessThan(0.4);
    expect(swing("both", 0).low.y).toBeLessThan(0.4);
    expect(swing("both", 1).low.y).toBeLessThan(0.4);
  });

  test("begins and ends with what it was doing", () => {
    const from = moves.run(0.4, 7.8);
    expect(strike(from, "both", 0, 0)).toEqual(from);
    expect(strike(from, "both", BLOW_SECONDS, 0)).toBe(from);
  });
});

describe("dying", () => {
  const start = moves.run(0.3, 7.8);

  test("begins with what it was doing and ends lying still", () => {
    for (const way of moves.DEATHS) {
      expect(moves.die(start, way, 0, 1)).toEqual(start);
      const end = moves.die(start, way, moves.DEATH_SECONDS, 1);
      const later = moves.die(start, way, moves.DEATH_SECONDS + 5, 1);
      const [a, b] = [body.points(end), body.points(later)];
      const moved = Math.max(...a.map((p, i) => Math.abs(p.y - (b[i]?.y ?? 9))));
      expect(moved, way).toBeLessThan(0.01);
      // On the ground, not above it.
      expect(body.low("body", later), way).toBeLessThan(0.04);
    }
  });

  test("it does not look as if it only crouched", () => {
    for (const way of ["plough", "crumple", "fold"] as const) {
      for (const side of [1, -1]) {
        const dead = moves.die(start, way, 5, side);
        // It slumps onto one flank, except where walls hold it up.
        const least = way === "fold" ? 0.25 : 0.4;
        expect(Math.abs(dead.roll + dead.twist), way).toBeGreaterThan(least);
        // The hind legs trail or stick out. They are not below it.
        const hips = RIG.hind.map((limb) => limb.joints[0]?.y ?? 0);
        const knees = RIG.hind.map((limb, i) => {
          const knee = limb.joints[1]?.toArray() ?? [9, 9, 9];
          return body.joint((HIND[i] ?? 0) + 1, knee, dead)[1];
        });
        expect(Math.min(...knees), way).toBeLessThan(Math.min(...hips) - 0.45);
      }
    }
  });

  test("on its back, the legs are in the air", () => {
    const dead = moves.die(start, "roll", 5, 1);
    expect(body.low("feet", dead)).toBeGreaterThan(0.5);
  });

  test("in a trench, nothing sticks into the walls beside it", () => {
    const widest = (way: moves.Death) =>
      Math.max(...body.points(moves.die(start, way, 5, 1)).map(({ x }) => Math.abs(x)));
    expect(widest("fold")).toBeLessThan(0.95);
    expect(widest("crumple")).toBeGreaterThan(1);
  });
});
