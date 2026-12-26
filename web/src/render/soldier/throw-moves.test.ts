import { beforeAll, describe, expect, test } from "vitest";
import { EDGE_M } from "./ledge-moves.ts";
import { MANNERS, NO_SHOT, run } from "./moves.ts";
import type { Pose } from "./pose.ts";
import { HEAD, LEFT_ARM, RIGHT_ARM, TORSO } from "./rig.ts";
import { Mannequin, MODELS } from "./testing.ts";
import { type Footing, RELEASE_SECONDS, THROW_SECONDS, throwing, toss } from "./throw-moves.ts";

const FOOTINGS: Footing[] = ["stand", "kneel", "edge", "below"];
const FRAME = 1 / 60;
const bodies = new Map<string, Mannequin>();
beforeAll(async () => {
  for (const model of MODELS) bodies.set(model, await Mannequin.of(model));
});

function cast(model: string) {
  const [body, manner] = [bodies.get(model), MANNERS[model]];
  if (!body || !manner) throw new Error(model);
  const { rig } = body;
  const at = (footing: Footing, ago: number, side = 0) =>
    toss(rig, manner, { ago, side }, footing, 0);
  const hand = (pose: Pose) => {
    const [x, y, z] = body.joint(RIGHT_ARM + 2, rig.rightArm.wrist, pose);
    return { right: x, high: y, ahead: -z };
  };
  /** The top of the helmet. */
  const head = (pose: Pose) => body.joint(HEAD, [0, 2, 0], pose)[1];
  return { body, rig, manner, at, hand, head };
}

describe.each(MODELS)("the throw of the %s", (model) => {
  test("begins and ends with both hands on the weapon", () => {
    const { at } = cast(model);
    for (const footing of FOOTINGS) {
      expect(at(footing, 0).throws).toBe(0);
      expect(at(footing, THROW_SECONDS).throws).toBe(0);
      expect(at(footing, RELEASE_SECONDS).throws).toBe(1);
    }
  });

  test("lets go above the head, while the hand goes forward", () => {
    const { rig, at, hand, head } = cast(model);
    for (const footing of FOOTINGS) {
      const now = at(footing, RELEASE_SECONDS);
      const [before, after] = [hand(at(footing, RELEASE_SECONDS - FRAME)), hand(now)];
      expect(after.high, footing).toBeGreaterThan(head(now) + 0.05);
      expect(after.ahead, footing).toBeGreaterThan(-rig.rightArm.shoulder[2]);
      // In metres per second.
      expect((after.ahead - before.ahead) / FRAME, footing).toBeGreaterThan(4);
    }
  });

  test("takes the arm back first", () => {
    const { at, hand } = cast(model);
    for (const footing of FOOTINGS) {
      const back = Math.min(...[0.2, 0.3, 0.4, 0.5].map((ago) => hand(at(footing, ago)).ahead));
      expect(back, footing).toBeLessThan(hand(at(footing, RELEASE_SECONDS)).ahead - 0.5);
    }
  });

  test("goes over the edge of a trench, with the head below it if that must be", () => {
    const { at, hand, head } = cast(model);
    for (const footing of ["edge", "below"] as const) {
      // The hand comes past the edge before it lets go.
      for (const ago of [RELEASE_SECONDS - 2 * FRAME, RELEASE_SECONDS]) {
        expect(hand(at(footing, ago)).high, footing).toBeGreaterThan(EDGE_M + 0.15);
      }
    }
    for (let ago = 0; ago < THROW_SECONDS; ago += FRAME) {
      expect(head(at("below", ago)), `${ago}`).toBeLessThan(EDGE_M + 0.1);
    }
  });

  test("keeps the weapon in the left hand, and every joint in its place", () => {
    const { body, rig, at } = cast(model);
    for (const footing of FOOTINGS) {
      for (const side of [-1.2, 0, 1.2]) {
        for (let ago = 0; ago < THROW_SECONDS; ago += 0.05) {
          const pose = at(footing, ago, side);
          for (const [bone, arm] of [
            [LEFT_ARM, rig.leftArm],
            [RIGHT_ARM, rig.rightArm],
          ] as const) {
            const apart = (a: number, b: number, spot: readonly [number, number, number]) => {
              const [p, q] = [body.joint(bone + a, spot, pose), body.joint(bone + b, spot, pose)];
              return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
            };
            const name = `${footing}, ${side}, ${ago.toFixed(2)}, ${bone}`;
            expect(apart(1, 2, arm.wrist), `wrist, ${name}`).toBeLessThan(0.02);
            expect(apart(0, 1, arm.elbow), `elbow, ${name}`).toBeLessThan(0.001);
          }
        }
      }
    }
  });

  test("has no jump in it", () => {
    const { at, hand, head } = cast(model);
    for (const footing of FOOTINGS) {
      let last = at(footing, 0);
      for (let ago = FRAME; ago < THROW_SECONDS + 2 * FRAME; ago += FRAME) {
        const now = at(footing, ago);
        const [a, b] = [hand(last), hand(now)];
        const moved = Math.hypot(a.right - b.right, a.high - b.high, a.ahead - b.ahead);
        expect(moved, `hand, ${footing}, ${ago.toFixed(2)}`).toBeLessThan(0.25);
        expect(Math.abs(head(last) - head(now)), `head, ${footing}`).toBeLessThan(0.05);
        last = now;
      }
    }
  });

  test("keeps the feet on the ground, and the weapon out of it", () => {
    const { body, at } = cast(model);
    for (const footing of FOOTINGS) {
      for (const ago of [0, 0.2, 0.4, RELEASE_SECONDS, 0.8, 1]) {
        const points = body.points(at(footing, ago));
        const low = (part: string) =>
          Math.min(...points.flatMap((p) => (p.part === part ? [p.y] : [])));
        expect(Math.abs(low("legs")), `${footing}, ${ago}`).toBeLessThan(0.13);
        expect(low("weapon"), `${footing}, ${ago}`).toBeGreaterThan(-0.02);
      }
    }
  });

  test("turns to the target, and leaves the legs alone on the run", () => {
    const { body, rig, manner, hand } = cast(model);
    const running = run(rig, manner, 0.3, 4.2, NO_SHOT);
    const on = (side: number) => throwing(manner, { ...running }, { ago: RELEASE_SECONDS, side });
    expect(on(0).left).toEqual(running.left);
    expect(on(0).right).toEqual(running.right);
    expect(hand(on(0)).high).toBeGreaterThan(2);
    const faces = (pose: Pose) => {
      const [a, b] = [body.joint(TORSO, [0, 1.6, 0], pose), body.joint(TORSO, [0, 1.6, -1], pose)];
      return Math.atan2(b[0] - a[0], a[2] - b[2]);
    };
    expect(faces(on(0.8))).toBeGreaterThan(faces(on(-0.8)) + 0.8);
  });
});
