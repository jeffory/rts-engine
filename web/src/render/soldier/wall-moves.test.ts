import { beforeAll, describe, expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import type { Cover, Situation } from "../figures.ts";
import { MANNERS, NO_SHOT } from "./moves.ts";
import type { Pose } from "./pose.ts";
import { WEAPON } from "./rig.ts";
import { Soldier } from "./soldier.ts";
import { Mannequin } from "./testing.ts";
import * as wallMoves from "./wall-moves.ts";

/** Those who hold a weapon to the shoulder. */
const MODELS = ["rifleman", "engineer", "launcher", "minigunner"] as const;
const bodies = new Map<string, Mannequin>();
beforeAll(async () => {
  for (const model of MODELS) bodies.set(model, await Mannequin.of(model));
});

function cast(model: string) {
  const [body, manner] = [bodies.get(model), MANNERS[model]];
  if (!body || !manner) throw new Error(model);
  return { body, rig: body.rig, manner };
}

/** In front of them, and as high as a finished one. */
const WALL: Cover = { way: 0, away: 1, high: 0.86 };
const FIRES = { shot: { ago: 0.6, side: 0 }, seconds: 1 };

describe.each(MODELS)("behind a low wall, the %s", (model) => {
  test.each([0.6, 0.86, 1])("shoots over the bags if they are %d m high", (high) => {
    const { body, rig, manner } = cast(model);
    const points = body.points(wallMoves.over(rig, manner, { ...WALL, high }, FIRES));
    // Bags lie up to half a metre before the middle of the wall.
    const ahead = points.filter(({ part, z }) => part === "weapon" && -z > WALL.away - 0.47);
    expect(ahead.length).toBeGreaterThan(0);
    expect(Math.min(...ahead.map(({ y }) => y))).toBeGreaterThan(high);
    const head = Math.max(...points.filter(({ part }) => part === "body").map(({ y }) => y));
    expect(head).toBeGreaterThan(high + 0.4);
    expect(Math.min(...points.map(({ y }) => y))).toBeGreaterThan(-0.12);
  });

  test("has the legs behind it meanwhile, and the knees are not in it", () => {
    const { body, rig, manner } = cast(model);
    for (const away of [0.75, 1]) {
      const points = body.points(wallMoves.over(rig, manner, { ...WALL, away }, FIRES));
      const legs = points.filter(({ part }) => part === "legs");
      expect(Math.max(...legs.map(({ y }) => y))).toBeLessThan(WALL.high);
      const below = points.filter(({ y }) => y < WALL.high);
      expect(Math.max(...below.map(({ z }) => -z))).toBeLessThan(away - 0.4);
    }
  });

  test("gets its head down as far as it can", () => {
    const { body, rig, manner } = cast(model);
    for (const sits of [false, true]) {
      const points = body.points(wallMoves.hide(rig, manner, 1, sits));
      const held = points.filter(({ part }) => part !== "tool");
      // Whoever has a pack on the back or a long weapon cannot hide it.
      const long = model === "minigunner" || model === "launcher";
      const most = manner.pack > 0.2 || long ? 1.45 : 1.12;
      expect(Math.max(...held.map(({ y }) => y))).toBeLessThan(most);
      expect(Math.min(...points.map(({ y }) => y))).toBeGreaterThan(-0.15);
    }
  });
});

describe("a soldier behind a low wall", () => {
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
    cover: WALL,
  };
  const FRAME = 1 / 60;
  function live(soldier: Soldier, seconds: number, around: Partial<Situation> = {}, speed = 0) {
    const seen: Pose[] = [];
    for (let t = 0; t < seconds - 1e-9; t += FRAME) {
      soldier.advance(speed * FRAME, { ...CALM, ...around }, FRAME);
      seen.push(soldier.pose());
    }
    return seen;
  }
  const make = (id = 0, model = "rifleman") => {
    const { rig, manner } = cast(model);
    return new Soldier(id, rig, manner);
  };
  const doing = (soldier: Soldier, seconds: number, around: Partial<Situation> = {}, speed = 0) => {
    live(soldier, seconds, around, speed);
    return soldier.doing;
  };

  test("stands there as long as nothing happens, and goes down on a knee to shoot", () => {
    const soldier = make();
    expect(doing(soldier, 1)).toBe("stand");
    soldier.fire(0.3);
    expect(doing(soldier, 0.5)).toBe("over");
    expect(doing(soldier, 4)).toBe("stand");
    expect(doing(soldier, 0.5, { suppressed: true })).toBe("over");
  });

  test("shoots on its feet over those who kneel at it", () => {
    const second = { cover: { ...WALL, away: 2 } };
    const soldier = make();
    soldier.fire(0);
    expect(doing(soldier, 0.5, second)).toBe("aim");
    expect(doing(soldier, 0.5, { ...second, suppressed: true })).toBe("over");
    expect(doing(soldier, 2, { ...second, suppressed: true, pinned: true })).toBe("hide");
  });

  test("is never seen to lie behind it", () => {
    const soldier = make();
    const pinned = { suppressed: true, pinned: true };
    expect(doing(soldier, 1, pinned)).toBe("hide");
    // Comes up for a moment whenever there is a shot.
    soldier.fire(0);
    expect(doing(soldier, 0.4, pinned)).toBe("over");
    expect(doing(soldier, 2, pinned)).toBe("hide");
    expect(doing(soldier, 0.5, pinned, 1.4)).toBe("crawl");
  });

  test("hides along the wall, whichever way that is", () => {
    for (const way of [0, 1, -2.5]) {
      for (const id of [0, 1, 2, 3]) {
        const soldier = make(id);
        live(soldier, 1.5, {
          heading: way + 0.4,
          suppressed: true,
          pinned: true,
          cover: { ...WALL, way },
        });
        const faces = way + 0.4 + soldier.turned - way;
        expect(Math.abs(Math.sin(faces)), `${way}, ${id}`).toBeGreaterThan(0.95);
      }
    }
  });

  test("does not care about one that is behind them", () => {
    const behind = { cover: { ...WALL, way: Math.PI } };
    const soldier = make();
    soldier.fire(0);
    expect(doing(soldier, 0.5, behind)).toBe("aim");
    expect(doing(soldier, 1, { ...behind, suppressed: true, pinned: true })).toBe("prone");
  });

  test("goes on with other things", () => {
    expect(doing(make(0, "engineer"), 1, { working: true })).toBe("dig");
    expect(doing(make(), 1, {}, 4)).toBe("run");
    const soldier = make();
    soldier.throw(0);
    expect(doing(soldier, 0.3)).toBe("throw");
  });

  test("gets up and down without a jump", () => {
    const soldier = make();
    const seen = live(soldier, 1);
    for (const around of [{ suppressed: true }, { suppressed: true, pinned: true }, {}]) {
      soldier.fire(0);
      seen.push(...live(soldier, 1.5, around));
    }
    for (let i = 1; i < seen.length; i++) {
      const [a, b] = [seen[i - 1], seen[i]];
      expect(Math.abs((a?.up ?? 0) - (b?.up ?? 0))).toBeLessThan(0.1);
    }
  });

  test("points the weapon at the target over the wall", () => {
    const { body, rig, manner } = cast("rifleman");
    const at = (side: number) => {
      const p = wallMoves.over(rig, manner, WALL, { shot: { ago: 0.6, side }, seconds: 0 });
      const [x, , z] = body.joint(WEAPON, rig.muzzle ?? [0, 0, 0], p);
      return Math.atan2(x, -z);
    };
    expect(at(0.8)).toBeGreaterThan(at(0) + 0.3);
    expect(at(-0.8)).toBeLessThan(at(0) - 0.3);
    expect(NO_SHOT.ago).toBeGreaterThan(9);
  });
});
