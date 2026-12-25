import { beforeAll, expect, test } from "vitest";
import { mix, type Pose, REST } from "./pose.ts";
import { ARM, BODY, FRONT, HIND, HOOD, RIG } from "./rig.ts";
import { Specimen } from "./testing.ts";

let body: Specimen;
beforeAll(async () => {
  body = await Specimen.catch();
});
const distance = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(...a.map((v, i) => v - (b[i] ?? 0)));
const HUNCHED: Pose = {
  ...REST,
  up: -0.25,
  ahead: 0.1,
  side: 0.05,
  pitch: 0.15,
  yaw: 0.1,
  roll: 0.1,
};

test("it looks like the model in the pose that it was made in", () => {
  const at = body.geometry.getAttribute("position");
  body.points(REST).forEach(({ x, y, z }, i) => {
    expect(distance([x, y, z], [at.getX(i), at.getY(i), at.getZ(i)])).toBeLessThan(0.001);
  });
});

/** All six, with the first of their three bones. */
const LIMBS = [
  [ARM, RIG.arms],
  [FRONT, RIG.front],
  [HIND, RIG.hind],
].flatMap(([bones, limbs]) =>
  [0, 1].map((side) => ({
    first: (bones as typeof ARM)[side] ?? 0,
    joints: ((limbs as typeof RIG.arms)[side] ?? RIG.arms[0]).joints.map((j) => j.toArray()),
  })),
);

test("all six tips stay where they are when the body moves", () => {
  for (const { first, joints } of LIMBS) {
    const tip = joints[3] ?? [9, 9, 9];
    expect(distance(body.joint(first + 2, tip, HUNCHED), tip), `bone ${first}`).toBeLessThan(0.02);
  }
});

test("no limb comes apart", () => {
  const [arm, front] = [REST.arms[0], REST.front[0]];
  const poses = [
    HUNCHED,
    { ...REST, up: 0.5 },
    { ...REST, up: -1, pitch: -0.4 },
    { ...REST, front: [{ ...front, ahead: 0.9, up: 0.3 }, front] },
    {
      ...REST,
      arms: [
        { ...arm, up: 2.9, ahead: 0.6, planted: 0 },
        { ...arm, ahead: 3 },
      ],
    },
  ] satisfies Pose[];
  for (const [i, p] of poses.entries()) {
    for (const { first, joints } of LIMBS) {
      [BODY, first, first + 1].forEach((inner, k) => {
        const joint = joints[k] ?? [9, 9, 9];
        const gap = distance(body.joint(inner, joint, p), body.joint(first + k, joint, p));
        expect(gap, `pose ${i}, bone ${first + k}`).toBeLessThan(0.002);
      });
    }
  }
});

test("each tip stands on the ground below it", () => {
  const slope = (right: number, ahead: number) => 0.15 * right + 0.1 * ahead;
  for (const { first, joints } of LIMBS) {
    const crouched = { ...REST, up: -0.2 };
    const [x, y, z] = body.joint(first + 2, joints[3] ?? [9, 9, 9], crouched, slope);
    expect(Math.abs(y - slope(x, -z)), `bone ${first}`).toBeLessThan(0.02);
  }
});

test("a blade stops at the ground, however hard it comes down", () => {
  const blow = { ...REST.arms[0], up: -0.8, ahead: 1.2, planted: 0 };
  const low = body.low("blades", { ...HUNCHED, pitch: 0.4, arms: [blow, blow] });
  expect(low).toBeGreaterThan(-0.05);
  expect(low).toBeLessThan(0.1);
});

test("no knee goes into the ground when the belly lies on it", () => {
  const flat = { ...REST, up: -0.95 };
  for (const { first, joints } of LIMBS) {
    expect(body.joint(first, joints[1] ?? [9, 9, 9], flat)[1], `bone ${first}`).toBeGreaterThan(
      0.05,
    );
  }
});

test("the hood tilts and turns on the body", () => {
  const brow = [0, 1.6, -0.8] as const;
  const at = (p: Partial<Pose>) => body.joint(HOOD, brow, { ...REST, ...p });
  expect(at({ nod: 0.3 })[1]).toBeLessThan(1.45);
  expect(at({ look: 0.3 })[0]).toBeGreaterThan(0.2);
  expect(at({ tip: 0.3 })[0]).toBeGreaterThan(0.05);
  expect(body.joint(BODY, brow, { ...REST, nod: 0.3 })).toEqual(body.joint(BODY, brow, REST));
});

test("halfway between two poses is the mean of their numbers", () => {
  const half = mix(
    REST,
    { ...HUNCHED, front: [REST.front[0], { ...REST.front[1], up: 0.4 }] },
    0.5,
  );
  expect(half.up).toBeCloseTo(-0.125, 6);
  expect(half.front[1].up).toBeCloseTo(0.2, 6);
  expect(half.arms).toEqual(REST.arms);
  expect(mix(REST, HUNCHED, 0)).toBe(REST);
  expect(mix(REST, HUNCHED, 1)).toBe(HUNCHED);
});
