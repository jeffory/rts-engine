import { describe, expect, test } from "vitest";
import { mix, type Pose, pose } from "./pose.ts";
import {
  BARRELS,
  HEAD,
  LEFT_ARM,
  LEFT_LEG,
  PELVIS,
  RIGHT_ARM,
  RIGHT_LEG,
  TOOL,
  TORSO,
  WEAPON,
} from "./rig.ts";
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
      [LEFT_LEG, rig.leftLeg.hip],
      [LEFT_LEG + 2, [rig.leftLeg.ankle[0], 0, rig.leftLeg.ankle[2]]],
      [RIGHT_LEG + 2, [rig.rightLeg.ankle[0], 0, rig.rightLeg.ankle[2] - 0.2]],
    ] as const) {
      expect(distance(body.joint(bone, joint, pose(rig)), joint), `bone ${bone}`).toBeLessThan(
        0.01,
      );
    }
    // The knees find their own place, close to where they were.
    expect(
      distance(body.joint(LEFT_LEG, rig.leftLeg.knee, pose(rig)), rig.leftLeg.knee),
    ).toBeLessThan(0.12);
  });

  test("keeps the feet where they are when the hips move", async () => {
    const body = await Mannequin.of(model);
    const { rig } = body;
    const sole = [rig.leftLeg.ankle[0], 0, rig.leftLeg.ankle[2]] as const;
    const crouched = pose(rig, { up: -0.35, ahead: 0.1, side: 0.05, pitch: 0.4, yaw: 0.2 });
    expect(distance(body.joint(LEFT_LEG + 2, sole, crouched), sole)).toBeLessThan(0.001);
  });

  test("never stretches a leg, or parts it at the knee", async () => {
    const body = await Mannequin.of(model);
    const { hip, knee, ankle, thigh, shin } = body.rig.leftLeg;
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
  const { leftLeg: left, rightLeg: right } = rig;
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
  const { ankle, toes } = rig.leftLeg;
  const ball = [ankle[0] + Math.sin(toes) * 0.24, 0, ankle[2] - Math.cos(toes) * 0.24] as const;
  const heel = [ankle[0], 0, ankle[2]] as const;
  const raised = pose(rig, { up: -0.1, left: { pitch: 0.7 } });
  expect(distance(body.joint(LEFT_LEG + 2, ball, raised), ball)).toBeLessThan(0.001);
  expect(body.joint(LEFT_LEG + 2, heel, raised)[1]).toBeGreaterThan(0.12);
});

test("raising the weapon brings its muzzle up, and pointing it right takes it there", async () => {
  const { rig, ...body } = await mannequin();
  const { muzzle } = rig;
  const [x, y] = body.joint(WEAPON, muzzle, pose(rig));
  const [, high] = body.joint(WEAPON, muzzle, pose(rig, { raise: 0.5 }));
  expect(high).toBeGreaterThan(y + 0.2);
  const [right] = body.joint(WEAPON, muzzle, pose(rig, { across: 0.5 }));
  expect(right).toBeGreaterThan(x + 0.2);
});

describe("a tool", () => {
  const front = [0, 1, -3.3] as const;

  test("is either in the hands or on the back, and the weapon where it is not", async () => {
    for (const model of ["engineer", "launcher"]) {
      const body = await Mannequin.of(model);
      const { rig } = body;
      const ahead = (bone: number, p: Pose) =>
        -body.joint(bone, bone === TOOL ? front : rig.muzzle, p)[2];
      const [armed, digging] = [pose(rig), pose(rig, { tool: 1 })];
      expect(ahead(WEAPON, armed), model).toBeGreaterThan(0.5);
      expect(ahead(TOOL, armed), model).toBeLessThan(-0.15);
      expect(ahead(TOOL, digging), model).toBeGreaterThan(0.5);
      expect(ahead(WEAPON, digging), model).toBeLessThan(0.05);
    }
  });
});

test("a weapon that stands does so on the ground beside its carrier, however they move", async () => {
  const body = await Mannequin.of("mortar");
  const { rig } = body;
  const ground = (right: number) => 0.2 * right;
  const lowest = (p: Pose) => {
    const weapon = body.points(p, ground).filter(({ part }) => part === "weapon");
    return Math.min(...weapon.map(({ y }) => y));
  };
  const kneeling = pose(rig, { up: -0.4, bend: 0.5, planted: 1 });
  expect(lowest(pose(rig, { planted: 1 }))).toBeCloseTo(lowest(kneeling), 5);
  expect(Math.abs(lowest(kneeling) - ground(0.42))).toBeLessThan(0.12);
  expect(lowest(pose(rig))).toBeGreaterThan(0.3);
});

test("hands that let go hang beside the hips, and can cover the ears", async () => {
  const { rig, ...body } = await mannequin();
  for (const [side, bone, { wrist }] of [
    [-1, LEFT_ARM, rig.leftArm],
    [1, RIGHT_ARM, rig.rightArm],
  ] as const) {
    const [x, y] = body.joint(bone + 2, wrist, pose(rig, { loose: 1 }));
    expect(x * side).toBeGreaterThan(0.25);
    expect(y).toBeLessThan(1.15);
    expect(body.joint(bone + 2, wrist, pose(rig, { cover: 1 }))[1]).toBeGreaterThan(1.7);
  }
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

test("the barrels of a minigun turn about their own middle", async () => {
  const body = await Mannequin.of("minigunner");
  const [x, y, z] = body.rig.barrels ?? [0, 0, 0];
  /** How far a point so high above the middle is from where the gun would have it. */
  const off = (spun: number, up: number) => {
    const held = { ...pose(body.rig), spun };
    const [turned, still] = [BARRELS, WEAPON].map((b) => body.joint(b, [x, y + up, z], held));
    return distance(turned ?? [], still ?? []);
  };
  expect(off(0, 0.1)).toBeCloseTo(0, 5);
  expect(off(1.7, 0)).toBeCloseTo(0, 5);
  expect(off(Math.PI, 0.1)).toBeCloseTo(0.2, 5);
});
