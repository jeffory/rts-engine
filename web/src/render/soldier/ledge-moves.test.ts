import { beforeAll, describe, expect, test } from "vitest";
import { bent } from "../testing.ts";
import * as ledgeMoves from "./ledge-moves.ts";
import { MANNERS, NO_SHOT } from "./moves.ts";
import { bend, boneNumbers, type Pose } from "./pose.ts";
import { HEAD, LEFT_ARM, RIGHT_ARM, WEAPON } from "./rig.ts";
import { Mannequin } from "./testing.ts";

const { EDGE_M } = ledgeMoves;
/** Everybody but the mortar carrier, who stays on the floor. */
const MODELS = ["rifleman", "engineer", "launcher", "minigunner"] as const;
const AIMS = { shot: { ago: 0.6, side: 0 }, seconds: 1 };
const bodies = new Map<string, Mannequin>();
beforeAll(async () => {
  for (const model of MODELS) bodies.set(model, await Mannequin.of(model));
});

function cast(model: string) {
  const [body, manner] = [bodies.get(model), MANNERS[model]];
  if (!body || !manner) throw new Error(model);
  const { rig } = body;
  const topOf = (pose: Pose, bone: number) => {
    const bones = new Float32Array(boneNumbers(rig));
    bend(bones, 0, rig, pose, () => 0);
    const all = bent(body.geometry, bones).filter((point) => point.bone === bone);
    return Math.max(...all.map(({ y }) => y));
  };
  const muzzle = (pose: Pose) => body.joint(WEAPON, rig.muzzle ?? [0, 0, 0], pose);
  return { body, rig, manner, topOf, muzzle };
}

describe.each(MODELS)("the %s on the ledge", (model) => {
  test("shoots over the edge, under fire as well", () => {
    const { rig, manner, topOf, muzzle } = cast(model);
    const [free, low] = [false, true].map((l) => ledgeMoves.brace(rig, manner, AIMS, l));
    if (!free || !low) throw new Error("no pose");
    for (const pose of [free, low]) {
      const [, y, z] = muzzle(pose);
      expect(y - EDGE_M).toBeGreaterThan(0.1);
      expect(-z).toBeGreaterThan(0.7);
      expect(topOf(pose, HEAD) - EDGE_M).toBeGreaterThan(0.4);
    }
    expect(topOf(low, HEAD)).toBeLessThan(topOf(free, HEAD) - 0.05);
  });

  test("looks out over the edge with nothing to shoot at", () => {
    const { rig, manner, topOf } = cast(model);
    expect(topOf(ledgeMoves.watch(rig, manner, 1), HEAD) - EDGE_M).toBeGreaterThan(0.4);
  });

  test("hides below the edge", () => {
    const { rig, manner, topOf } = cast(model);
    for (const seconds of [0, 1.1, 2.3]) {
      const poses = [
        ledgeMoves.crouch(rig, manner, seconds),
        ledgeMoves.sit(rig, manner, seconds, false),
        ledgeMoves.sit(rig, manner, seconds, true),
      ];
      for (const pose of poses) expect(topOf(pose, HEAD)).toBeLessThan(EDGE_M);
    }
  });

  test("shoots without showing the head when pinned down", () => {
    const { rig, manner, topOf, muzzle } = cast(model);
    const pose = ledgeMoves.blind(rig, manner, { shot: { ago: 0.6, side: -0.8 }, seconds: 1 });
    expect(topOf(pose, HEAD)).toBeLessThan(EDGE_M + 0.02);
    expect(muzzle(pose)[1] - EDGE_M).toBeGreaterThan(0.05);
  });

  test("holds the weapon with both hands", () => {
    const { body, rig, manner } = cast(model);
    const shots = (sides: number[]) =>
      sides.map((side) => ({ shot: { ago: 0.05, side }, seconds: 0 }));
    const poses = [
      ...shots([-1, -0.5, 0, 0.5, 1]).map((m) => ledgeMoves.brace(rig, manner, m)),
      // Shot with the left side ahead, so the target is on the left.
      ...shots([-1.1, -0.8, -0.5]).map((m) => ledgeMoves.blind(rig, manner, m)),
      ledgeMoves.watch(rig, manner, 1),
      ledgeMoves.crouch(rig, manner, 1),
      ledgeMoves.sit(rig, manner, 1, false),
      ledgeMoves.sit(rig, manner, 1, true),
      ...[0.2, 0.4, 0.6, 0.8].map((t) => ledgeMoves.climb(rig, manner, t, t)),
    ];
    for (const pose of poses) {
      for (const [bone, { wrist }] of [
        [LEFT_ARM, rig.leftArm],
        [RIGHT_ARM, rig.rightArm],
      ] as const) {
        const [a, b] = [body.joint(bone + 1, wrist, pose), body.joint(bone + 2, wrist, pose)];
        expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(0.02);
      }
    }
  });

  test("keeps its feet on it, and on the way up out of it", () => {
    const { body, rig, manner } = cast(model);
    const lowest = (pose: Pose) =>
      Math.min(...body.points(pose).flatMap(({ part, y }) => (part === "legs" ? [y] : [])));
    for (const pose of [
      ledgeMoves.brace(rig, manner, AIMS),
      ledgeMoves.watch(rig, manner, 1),
      ledgeMoves.crouch(rig, manner, 1),
      ledgeMoves.sit(rig, manner, 1, true),
      ledgeMoves.blind(rig, manner, AIMS),
    ]) {
      expect(lowest(pose)).toBeGreaterThan(-0.06);
      expect(lowest(pose)).toBeLessThan(0.06);
    }
    for (const [climbed, rise] of [
      [0, 0],
      [0.3, 0.2],
      [0.5, 0.5],
      [0.7, 0.6],
      [1, 1],
    ] as const) {
      const above = lowest(ledgeMoves.climb(rig, manner, climbed, rise)) + rise;
      expect(above, `${climbed} of the way`).toBeGreaterThan(-0.06);
    }
  });
});

test("a shot kicks on the ledge as it does elsewhere", () => {
  const { rig, manner, muzzle } = cast("rifleman");
  const at = (ago: number) =>
    muzzle(ledgeMoves.brace(rig, manner, { shot: { ago, side: 0 }, seconds: 0 }))[2];
  expect(at(0.03)).toBeGreaterThan(at(1) + 0.02);
  expect(at(NO_SHOT.ago)).toBeDefined();
});
