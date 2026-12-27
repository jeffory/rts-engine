import { beforeAll, describe, expect, test } from "vitest";
import { lean, press, reel, shield, storm } from "./door-moves.ts";
import { MANNERS, NO_SHOT, run, stand } from "./moves.ts";
import type { Pose } from "./pose.ts";
import { HEAD, LEFT_ARM, RIGHT_ARM, TORSO } from "./rig.ts";
import { Mannequin, MODELS } from "./testing.ts";

/** From where they are drawn to the logs behind them. See `PRESSED_M`. */
const WALL_M = 0.44;
const bodies = new Map<string, Mannequin>();
beforeAll(async () => {
  for (const model of MODELS) bodies.set(model, await Mannequin.of(model));
});

function cast(model: string) {
  const [body, manner] = [bodies.get(model), MANNERS[model]];
  if (!body || !manner) throw new Error(model);
  const head = (pose: Pose) => body.joint(HEAD, [0, 2, 0], pose);
  /** Which way the face is turned, to the right in radians. */
  const looks = (pose: Pose, bone = HEAD) => {
    const [a, b] = [body.joint(bone, [0, 1.6, 0], pose), body.joint(bone, [0, 1.6, -1], pose)];
    return Math.atan2(b[0] - a[0], a[2] - b[2]);
  };
  return { body, rig: body.rig, manner, head, looks };
}
const MOMENT = { seconds: 0, shot: NO_SHOT };

test("a rifleman has the back to the wall, and nothing in it", () => {
  // Nobody else clears structures. What the others carry on their back is longer.
  const { body, rig, manner } = cast("rifleman");
  for (const side of [1, -1]) {
    for (const pose of [press(rig, manner, side, 0), shield(rig, manner, side, 0)]) {
      const back = Math.max(...body.points(pose).map(({ z }) => z));
      expect(back).toBeLessThan(WALL_M + 0.06);
      expect(back).toBeGreaterThan(WALL_M - 0.2);
    }
  }
});

describe.each(MODELS)("the %s at a door", (model) => {
  test("looks at the door as it waits, and away from it before something goes off", () => {
    const { rig, manner, looks, head } = cast(model);
    for (const side of [1, -1]) {
      const [waits, hides] = [press(rig, manner, side, 0), shield(rig, manner, side, 0)];
      expect(looks(waits) * side).toBeGreaterThan(0.6);
      expect(looks(hides) * side).toBeLessThan(-0.3);
      expect(head(hides)[1]).toBeLessThan(head(waits)[1] - 0.15);
    }
  });

  test("leans round the post with the body, and the feet stay behind", () => {
    const { rig, manner, head } = cast(model);
    for (const side of [1, -1]) {
      const pose = lean(rig, manner, MOMENT, side);
      const straight = lean(rig, manner, MOMENT, 0);
      expect((head(pose)[0] - head(straight)[0]) * side).toBeGreaterThan(0.25);
      const far = side > 0 ? pose.left : pose.right;
      expect(far.x * side).toBeLessThan(0.05);
    }
  });

  test("goes in with the weapon up, lower than it runs", () => {
    const { body, rig, manner, head } = cast(model);
    const muzzle = (pose: Pose) => {
      const points = body.points(pose).filter(({ part }) => part === "weapon");
      return points.reduce((a, b) => (b.z < a.z ? b : a));
    };
    for (const phase of [0, 0.25, 0.5, 0.75]) {
      const pose = storm(rig, manner, phase, 4, NO_SHOT);
      expect(head(pose)[1]).toBeLessThan(head(run(rig, manner, phase, 4, NO_SHOT))[1]);
      if (manner.planted || manner.setsUp) continue;
      expect(muzzle(pose).y).toBeGreaterThan(1.05);
      expect(muzzle(pose).z).toBeLessThan(-0.6);
    }
  });

  test("lets go of the weapon and covers its head after a blast", () => {
    const { body, rig, manner, head } = cast(model);
    for (const ago of [0, 0.2, 0.7, 1.4, 2.1]) {
      const pose = reel(rig, manner, ago);
      const [x, y, z] = head(pose);
      expect(y).toBeLessThan(head(stand(rig, manner, 0))[1] - 0.25);
      expect([pose.loose, pose.cover]).toEqual([1, 1]);
      for (const bone of [LEFT_ARM + 2, RIGHT_ARM + 2]) {
        const wrist = bone === LEFT_ARM + 2 ? rig.leftArm.wrist : rig.rightArm.wrist;
        const hand = body.joint(bone, [...wrist], pose);
        const away = Math.hypot(hand[0] - x, hand[1] - y, hand[2] - z);
        expect(away).toBeLessThan(0.55);
      }
      if (manner.planted) continue;
      const weapon = body.points(pose).filter(({ part }) => part === "weapon");
      const muzzle = weapon.reduce((a, b) => (b.y < a.y ? b : a));
      expect(muzzle.y).toBeLessThan(0.95);
      expect(muzzle.y, "not in the floor").toBeGreaterThan(0.02);
    }
    // They do not just freeze.
    const [a, b] = [reel(rig, manner, 0.5), reel(rig, manner, 1)].map(head);
    expect(Math.hypot(...[0, 1, 2].map((i) => (a?.[i] ?? 0) - (b?.[i] ?? 0)))).toBeGreaterThan(
      0.04,
    );
  });

  test("keeps its chest over its feet", () => {
    const { body, rig, manner } = cast(model);
    for (const side of [1, -1]) {
      const pose = lean(rig, manner, MOMENT, side);
      const [x, , z] = body.joint(TORSO, [0, 1.4, 0], pose);
      expect(Math.hypot(x, z)).toBeLessThan(0.6);
    }
  });
});
