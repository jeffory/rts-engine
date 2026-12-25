import { beforeAll, expect, test } from "vitest";
import { mix, type Pose, REST } from "./pose.ts";
import { ARM, CHEST, FRONT, HEAD, HIND, RIG, RUMP, TAIL } from "./rig.ts";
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

test("the feet stay where they are when the body moves", () => {
  for (const [bone, limb] of [
    [FRONT[0] + 2, RIG.front[0]],
    [FRONT[1] + 2, RIG.front[1]],
    [HIND[0] + 3, RIG.hind[0]],
    [HIND[1] + 3, RIG.hind[1]],
  ] as const) {
    const toes = limb?.joints.at(-1)?.toArray() ?? [9, 9, 9];
    expect(distance(body.joint(bone, toes, HUNCHED), toes), `bone ${bone}`).toBeLessThan(0.001);
  }
});

test("no limb stretches or comes apart", () => {
  const poses = [
    HUNCHED,
    { ...REST, up: 0.5 },
    { ...REST, up: -0.45, pitch: -0.4 },
    { ...REST, hind: [{ ...REST.hind[0], ahead: 0.9, lift: 0.3 }, REST.hind[1]] },
    {
      ...REST,
      arms: [
        { ...REST.arms[0], up: 2.4, ahead: 0.6 },
        { ...REST.arms[1], ahead: 3 },
      ],
    },
  ] satisfies Pose[];
  for (const [i, p] of poses.entries()) {
    for (const [firsts, limbs, roots] of [
      [FRONT, RIG.front, CHEST],
      [HIND, RIG.hind, RUMP],
      [ARM, RIG.arms, CHEST],
    ] as const) {
      limbs.forEach(({ joints }, side) => {
        const chain = [roots, ...joints.slice(0, -1).map((_, k) => (firsts[side] ?? 0) + k)];
        for (let k = 0; k + 1 < chain.length; k++) {
          const joint = joints[k]?.toArray() ?? [9, 9, 9];
          const [inner, outer] = [chain[k] ?? 0, chain[k + 1] ?? 0];
          const gap = distance(body.joint(inner, joint, p), body.joint(outer, joint, p));
          expect(gap, `pose ${i}, bone ${outer}`).toBeLessThan(0.002);
        }
      });
    }
  }
});

test("each foot stands on the ground below it", () => {
  const slope = (right: number, ahead: number) => 0.15 * right + 0.1 * ahead;
  const crouched = { ...REST, up: -0.2 };
  for (const [side, limb] of RIG.front.entries()) {
    const toes = limb.joints.at(-1)?.toArray() ?? [9, 9, 9];
    const [x, y, z] = body.joint((FRONT[side] ?? 0) + 2, toes, crouched, slope);
    expect(Math.abs(y - slope(x, -z))).toBeLessThan(0.04);
  }
});

test("a blade stops at the ground, however hard it comes down", () => {
  const blow = { ...REST.arms[0], up: -0.8, ahead: 1.7 };
  const low = body.low("blades", { ...HUNCHED, pitch: 0.4, arms: [blow, blow] });
  expect(low).toBeGreaterThan(-0.05);
  expect(low).toBeLessThan(0.1);
});

test("the head and the tail follow what is in front of them", () => {
  const nose = [0, 0.8, -1.4] as const;
  const tail = [0, 0.8, 1.5] as const;
  expect(body.joint(HEAD, nose, { ...REST, nod: 0.3 })[1]).toBeLessThan(0.75);
  expect(body.joint(HEAD, nose, { ...REST, look: 0.3 })[0]).toBeGreaterThan(0.1);
  expect(body.joint(TAIL, tail, { ...REST, tail: 0.3 })[1]).toBeGreaterThan(1);
  expect(body.joint(TAIL, tail, { ...REST, tuck: 0.3 })[1]).toBeLessThan(0.6);
});

test("halfway between two poses is the mean of their numbers", () => {
  const half = mix(
    REST,
    { ...HUNCHED, front: [REST.front[0], { ...REST.front[1], lift: 0.4 }] },
    0.5,
  );
  expect(half.up).toBeCloseTo(-0.125, 6);
  expect(half.front[1].lift).toBeCloseTo(0.2, 6);
  expect(half.arms).toEqual(REST.arms);
  expect(mix(REST, HUNCHED, 0)).toBe(REST);
  expect(mix(REST, HUNCHED, 1)).toBe(HUNCHED);
});
