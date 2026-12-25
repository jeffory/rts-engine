import { describe, expect, test } from "vitest";
import { mix, pose } from "./pose.ts";
import { HEAD, LEFT_LEG, PELVIS, RIGHT_LEG, TORSO, WEAPON } from "./rig.ts";
import { Mannequin, MODELS } from "./testing.ts";

const distance = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(...a.map((v, i) => v - (b[i] ?? 0)));

describe.each(MODELS)("the %s", (model) => {
  test("looks like the model in the pose that it was made in", async () => {
    const body = await Mannequin.of(model);
    const { rig } = body;
    for (const [bone, joint] of [
      [PELVIS, rig.middle],
      [TORSO, rig.neck],
      [HEAD, [0, 2, 0]],
      [LEFT_LEG, rig.left.hip],
      [LEFT_LEG + 2, [rig.left.ankle[0], 0, rig.left.ankle[2]]],
      [RIGHT_LEG + 2, [rig.right.ankle[0], 0, rig.right.ankle[2] - 0.2]],
    ] as const) {
      expect(distance(body.joint(bone, joint, pose(rig)), joint), `bone ${bone}`).toBeLessThan(
        0.01,
      );
    }
    // Free arms are spread out in the model, and hold the weapon in every pose.
    const [weapon, held] = [WEAPON, [0.3, 1, -0.6]] as const;
    if (!rig.free) {
      expect(distance(body.joint(weapon, held, pose(rig)), held)).toBeLessThan(0.01);
    }
    // The knees find their own place, close to where they were.
    expect(distance(body.joint(LEFT_LEG, rig.left.knee, pose(rig)), rig.left.knee)).toBeLessThan(
      0.12,
    );
  });

  test("keeps the feet where they are when the hips move", async () => {
    const body = await Mannequin.of(model);
    const { rig } = body;
    const sole = [rig.left.ankle[0], 0, rig.left.ankle[2]] as const;
    const crouched = pose(rig, { up: -0.35, ahead: 0.1, side: 0.05, pitch: 0.4, yaw: 0.2 });
    expect(distance(body.joint(LEFT_LEG + 2, sole, crouched), sole)).toBeLessThan(0.001);
  });

  test("never stretches a leg, or parts it at the knee", async () => {
    const body = await Mannequin.of(model);
    const { hip, knee, ankle, thigh, shin } = body.rig.left;
    for (const p of [
      pose(body.rig, { up: -0.5 }),
      pose(body.rig, { up: 0.4 }),
      pose(body.rig, { left: { ahead: 1.5, lift: 0.4, pitch: 0.6 } }),
      pose(body.rig, { up: -0.75, pitch: 1.5, left: { ahead: -1.4, pitch: 1.35, kneeOut: 1 } }),
    ]) {
      const at = body.joint(LEFT_LEG, knee, p);
      expect(distance(body.joint(LEFT_LEG, hip, p), at)).toBeCloseTo(thigh, 4);
      expect(distance(body.joint(LEFT_LEG + 1, knee, p), at)).toBeLessThan(0.001);
      expect(distance(body.joint(LEFT_LEG + 1, ankle, p), at)).toBeCloseTo(shin, 4);
    }
  });
});

test("each foot stands on the ground below it", async () => {
  const { rig, ...body } = await mannequin();
  const slope = (right: number) => 0.3 * right;
  const { left, right } = rig;
  const crouched = pose(rig, { up: -0.2 });
  for (const [bone, { ankle }] of [
    [LEFT_LEG + 2, left],
    [RIGHT_LEG + 2, right],
  ] as const) {
    const [, y] = body.joint(bone, [ankle[0], 0, ankle[2]], crouched, slope);
    expect(y).toBeCloseTo(slope(ankle[0]), 3);
  }
});

test("on its toes, a foot turns about them", async () => {
  const { rig, ...body } = await mannequin();
  const { ankle, toes } = rig.left;
  const ball = [ankle[0] + Math.sin(toes) * 0.24, 0, ankle[2] - Math.cos(toes) * 0.24] as const;
  const heel = [ankle[0], 0, ankle[2]] as const;
  const raised = pose(rig, { up: -0.1, left: { pitch: 0.7 } });
  expect(distance(body.joint(LEFT_LEG + 2, ball, raised), ball)).toBeLessThan(0.001);
  expect(body.joint(LEFT_LEG + 2, heel, raised)[1]).toBeGreaterThan(0.12);
});

test("raising the weapon brings its muzzle up, and pointing it right takes it there", async () => {
  const { rig, ...body } = await mannequin();
  const muzzle = rig.muzzle ?? [0, 0, 0];
  const [x, y] = body.joint(WEAPON, muzzle, pose(rig));
  const [, high] = body.joint(WEAPON, muzzle, pose(rig, { raise: 0.5 }));
  expect(high).toBeGreaterThan(y + 0.2);
  const [right] = body.joint(WEAPON, muzzle, pose(rig, { across: 0.5 }));
  expect(right).toBeGreaterThan(x + 0.2);
});

test("poses mix evenly, and the originals stay as they are", async () => {
  const { rig } = await mannequin();
  const [a, b] = [pose(rig, { up: 0, left: { lift: 0 } }), pose(rig, { up: 1, left: { lift: 2 } })];
  const half = mix(a, b, 0.5);
  expect([half.up, half.left.lift]).toEqual([0.5, 1]);
  expect(half.right).toEqual(a.right);
  expect(mix(a, b, 0)).toEqual(a);
  expect(mix(a, b, 1)).toEqual(b);
  expect([a.up, b.up]).toEqual([0, 1]);
});

async function mannequin() {
  const body = await Mannequin.of("rifleman");
  return { rig: body.rig, joint: body.joint.bind(body) };
}
