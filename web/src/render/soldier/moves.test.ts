import { beforeAll, describe, expect, test } from "vitest";
import { bonesOf } from "../testing.ts";
import * as moves from "./moves.ts";
import { mix, type Pose } from "./pose.ts";
import { HEAD, LEFT_ARM, LEFT_LEG, RIGHT_ARM, RIGHT_LEG, TOOL, WEAPON } from "./rig.ts";
import { Mannequin, MODELS, PARTS, type Point } from "./testing.ts";

const { MANNERS, NO_SHOT } = moves;
const CALM = { shot: NO_SHOT, seconds: 0 };
const bodies = new Map<string, Mannequin>();
beforeAll(async () => {
  for (const model of MODELS) bodies.set(model, await Mannequin.of(model));
});

function cast(model: string) {
  const body = bodies.get(model);
  const manner = MANNERS[model];
  if (!body || !manner) throw new Error(model);
  return { body, rig: body.rig, manner };
}
const times = (count: number) => Array.from({ length: count }, (_, i) => i / count);
const top = (points: Point[]) => Math.max(...points.map(({ y }) => y));

describe.each(MODELS)("the %s", (model) => {
  test("runs without sliding over the ground", () => {
    const { body, rig, manner } = cast(model);
    for (const [move, speed] of [
      [moves.run, 4.2],
      [moves.run, 3.2],
      [moves.duck, 2.5],
      [moves.duck, 2.1],
    ] as const) {
      for (const [side, bone] of [
        ["left", LEFT_LEG],
        ["right", RIGHT_LEG],
      ] as const) {
        const { ankle, toes } = side === "left" ? rig.leftLeg : rig.rightLeg;
        const ball = [ankle[0] + Math.sin(toes) * 0.24, 0, ankle[2] - Math.cos(toes) * 0.24];
        let down: [x: number, z: number] | undefined;
        for (const t of times(120)) {
          // From where this foot comes down.
          const phase = t + (side === "left" ? 0 : 0.5);
          const pose = move(rig, manner, phase, speed, NO_SHOT);
          if (pose[side].lift > 0) continue;
          const [x, y, z] = body.joint(bone + 2, ball as [number, number, number], pose);
          const at: [number, number] = [x, z - t * moves.strideAt(speed)];
          down ??= at;
          const slid = Math.hypot(at[0] - down[0], at[1] - down[1]);
          expect(slid, `${move.name} at ${speed}, ${side}, ${t}`).toBeLessThan(0.03);
          // The last push leaves the ground a little early.
          expect(Math.abs(y)).toBeLessThan(0.1);
        }
        expect(down).toBeDefined();
      }
    }
  });

  test("never sinks into the ground", () => {
    const { body, rig, manner } = cast(model);
    const start = moves.stand(rig, manner, 0);
    const all: [name: string, poses: Pose[]][] = [
      ["run", times(16).map((t) => moves.run(rig, manner, t, 4.2, NO_SHOT))],
      ["duck", times(16).map((t) => moves.duck(rig, manner, t, 2.5, NO_SHOT))],
      ["stand", times(8).map((t) => moves.stand(rig, manner, t * 14))],
      ["aim", [moves.aim(rig, manner, CALM)]],
      ["kneel", [moves.kneel(rig, manner, CALM)]],
      ["huddle", [moves.huddle(rig, manner, 0)]],
      ["prone", times(8).map((t) => moves.prone(rig, manner, { ...CALM, seconds: t * 5 }))],
      ["crawl", times(16).map((t) => moves.crawl(rig, manner, t))],
      ["mount", times(12).map((t) => moves.mount(rig, manner, t, "down", CALM))],
      ["mount lying", times(12).map((t) => moves.mount(rig, manner, t, "lying", CALM))],
      ["dig", times(16).map((t) => moves.dig(rig, t * moves.DIG_SECONDS))],
      ...moves.WAYS.map((way): [string, Pose[]] => [
        `fall ${way}`,
        [0.1, 0.3, 0.5, 0.7, 3].map((t) => moves.fall(rig, manner, start, way, t)),
      ]),
    ];
    // The blade of a shovel does go in, and those on their backs lie on it.
    const deep = (name: string, part: string) =>
      part !== "tool" ? 0.13 : name === "dig" ? 0.5 : name === "fall back" ? 0.3 : 0.13;
    for (const [name, poses] of all) {
      poses.forEach((pose, i) => {
        const whole = body.points(pose);
        for (const part of PARTS) {
          const points = whole.filter((point) => point.part === part);
          if (points.length === 0) continue;
          const low = Math.min(...points.map(({ y }) => y));
          expect(low, `${name} ${i}, ${part}`).toBeGreaterThan(-deep(name, part));
        }
      });
    }
  });

  test("gets lower the more it is shot at", () => {
    const { body, rig, manner } = cast(model);
    // Of the helmet, as some have a pack that is higher.
    const height = (pose: Pose) => body.joint(HEAD, [0, 2, 0], pose)[1];
    const standing = height(moves.stand(rig, manner, 0));
    const kneeling = height(moves.kneel(rig, manner, CALM));
    const lying = height(moves.prone(rig, manner, CALM));
    expect(standing).toBeGreaterThan(1.95);
    expect(kneeling).toBeLessThan(standing - 0.35);
    expect(lying).toBeLessThan(kneeling - 0.1);
    // Nobody can lie on a mortar.
    if (!manner.planted) expect(lying).toBeLessThan(1);
    expect(height(moves.crawl(rig, manner, 0.3))).toBeLessThan(manner.planted ? 1.85 : 1.05);
    expect(height(moves.duck(rig, manner, 0.2, 2.5, NO_SHOT))).toBeLessThan(
      height(moves.run(rig, manner, 0.2, 2.5, NO_SHOT)) - 0.08,
    );
  });

  test("falls from what it was doing and then lies still", () => {
    const { body, rig, manner } = cast(model);
    const start = moves.run(rig, manner, 0.3, 4.2, NO_SHOT);
    for (const way of moves.WAYS) {
      expect(moves.fall(rig, manner, start, way, 0)).toEqual(start);
      const down = moves.fall(rig, manner, start, way, moves.FALL_SECONDS);
      const later = moves.fall(rig, manner, start, way, moves.FALL_SECONDS + 5);
      expect(Math.abs(down.up - later.up)).toBeLessThan(0.002);
      expect(Math.abs(down.bend - later.bend)).toBeLessThan(0.002);
      // The crane of a rigger is over his head, also when he sits.
      const crane = (i: number) => body.geometry.getAttribute("position").getY(i) > 2.15;
      const highest = top(
        body
          .points(later)
          .filter(({ part }, i) => !crane(i) && (part === "legs" || part === "body")),
      );
      const sits = way === "slump" || (manner.planted && way !== "back");
      // Planks on the back reach over the head.
      expect(highest, way).toBeLessThan(sits ? 1.42 : 1);
    }
  });
});

/** Which way the weapon points, in radians to the right of and above level. */
function pointing(body: Mannequin, pose: Pose): { right: number; up: number } {
  const { muzzle } = body.rig;
  // The barrel, from a hand's width behind its end.
  const at = body.geometry.getAttribute("position");
  let rear = muzzle;
  let far = 0;
  body.points(pose).forEach(({ part }, i) => {
    const point = [at.getX(i), at.getY(i), at.getZ(i)] as const;
    const away = Math.hypot(...point.map((v, k) => v - (muzzle[k] ?? 0)));
    if (part === "weapon" && away > far && point[1] > 0.9) [rear, far] = [point, away];
  });
  const [from, to] = [body.joint(WEAPON, rear, pose), body.joint(WEAPON, muzzle, pose)];
  const [dx, dy, dz] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  return { right: Math.atan2(dx, -dz), up: Math.atan2(dy, Math.hypot(dx, dz)) };
}

/** Everyone whose gun has to be set up. */
test("feet on wide plates do not step on each other", () => {
  const { body, rig, manner } = cast("hand");
  const bones = bonesOf(body.geometry, 0.9);
  const across = (pose: Pose, bone: number) =>
    body.points(pose).flatMap(({ x }, i) => (bones[i]?.has(bone) ? [x] : []));
  for (const speed of [1, 3.8]) {
    for (const phase of times(12)) {
      const pose = moves.run(rig, manner, phase, speed, NO_SHOT);
      const [left, right] = [across(pose, LEFT_LEG + 2), across(pose, RIGHT_LEG + 2)];
      const between = Math.min(...right) - Math.max(...left);
      expect(between, `${speed} m/s, ${phase.toFixed(2)}`).toBeGreaterThan(0);
    }
  }
});

const CREWS = MODELS.filter((model) => MANNERS[model]?.setsUp);

describe.each(CREWS)("the gun of the %s", (model) => {
  /** Where the point is that it stands on, and how high the helmet is. */
  function seen(pose: Pose, ground?: (right: number, ahead: number) => number) {
    const { body, rig } = cast(model);
    const foot = rig.bipod?.feet ?? rig.stands?.base ?? [0, 0, 0];
    const [bone, folds] = rig.bipod ? [TOOL, true] : [WEAPON, false];
    const [x, y, z] = body.joint(bone, foot, pose, ground);
    return { folds, foot: { x, y, ahead: -z }, head: body.joint(HEAD, [0, 2, 0], pose, ground)[1] };
  }
  const mounted = (done: number, stance: moves.Stance = "down") => {
    const { rig, manner } = cast(model);
    return moves.mount(rig, manner, done, stance, CALM);
  };

  test("is in the hands when packed, and stands on the ground when set up", () => {
    const { rig, manner } = cast(model);
    const { up: standing } = moves.stand(rig, manner, 0);
    for (const packed of [moves.stand(rig, manner, 0), mounted(0)]) {
      expect(seen(packed).foot.y).toBeGreaterThan(0.6);
      expect(Math.abs(packed.up - standing)).toBeLessThan(0.1);
    }
    for (const stance of ["down", "lying"] as const) {
      expect(Math.abs(seen(mounted(1, stance)).foot.y)).toBeLessThan(0.03);
    }
    // Whoever has it up has gone down to it.
    expect(seen(mounted(1)).head).toBeLessThan(seen(mounted(0)).head - 0.4);
  });

  test("goes down little by little, and without a jump", () => {
    const steps = 60;
    for (const stance of ["down", "lying", "upright"] as const) {
      const all = Array.from({ length: steps + 1 }, (_, i) => seen(mounted(i / steps, stance)));
      for (let i = 1; i <= steps; i++) {
        const [a, b] = [all[i - 1], all[i]];
        if (!a || !b) continue;
        const moved = Math.hypot(
          a.foot.x - b.foot.x,
          a.foot.y - b.foot.y,
          a.foot.ahead - b.foot.ahead,
        );
        expect(moved, `${stance}, ${i}`).toBeLessThan(0.14);
        expect(Math.abs(a.head - b.head), `${stance}, ${i}`).toBeLessThan(0.1);
      }
    }
  });

  test("can be told apart in the middle from one that is packed or ready", () => {
    const [packed, half, ready] = [0, 0.5, 1].map((done) => seen(mounted(done)));
    if (!packed || !half || !ready) throw new Error();
    expect(half.head).toBeLessThan(packed.head - 0.25);
    const differs = Math.abs(half.head - ready.head) + Math.abs(half.foot.y - ready.foot.y);
    expect(differs).toBeGreaterThan(0.1);
  });

  test("stands on the ground where that is not level", () => {
    const step = (_: number, ahead: number) => (ahead > 0.3 ? 0.2 : 0);
    const { foot } = seen(mounted(1), step);
    expect(foot.y).toBeCloseTo(step(0, foot.ahead), 1);
  });
});

describe("the gun of a minigunner on an edge", () => {
  const model = "minigunner";
  /** Of a hole in the ground, a low wall, a wreck, and a trench from inside. */
  const HEIGHTS = [0.5, 0.7, 0.9, 1.05, 1.3, 1.8, 2.3];
  const WALL_AHEAD = 0.5;
  const edgeOf = (high: number, turn = 0): moves.Edge => {
    const edge = { right: 0, ahead: 0, high: 0 };
    const wall = (right: number, ahead: number) =>
      right * Math.sin(turn) + ahead * Math.cos(turn) >= WALL_AHEAD ? high : 0;
    expect(moves.findEdge(edge, wall, turn)).toBe(true);
    return edge;
  };
  const feet = (pose: Pose) => {
    const { body, rig } = cast(model);
    if (!rig.bipod) throw new Error("no legs");
    const [x, y, z] = body.joint(TOOL, rig.bipod.feet, pose);
    return { x, y, ahead: -z };
  };
  const gunner = () => cast(model);

  test("is found where the ground rises, and only there", () => {
    const edge = { right: 0, ahead: 0, high: 0 };
    expect(moves.findEdge(edge, () => 0, 0)).toBe(false);
    const slope = (_: number, ahead: number) => 0.2 * ahead;
    expect(moves.findEdge(edge, slope, 0)).toBe(false);
    const { right, ahead, high } = edgeOf(1.2, 0.6);
    expect(high).toBeCloseTo(1.2);
    expect(Math.atan2(right, ahead)).toBeCloseTo(0.6);
    expect(Math.hypot(right, ahead)).toBeGreaterThan(WALL_AHEAD);
  });

  test("stands on it with both legs, level, and with the gunner's head above it", () => {
    const { body, rig, manner } = gunner();
    // On the ground it is level too, and this model looks up a little then.
    const level = pointing(body, moves.man(rig, manner, "down", CALM)).up;
    for (const high of HEIGHTS) {
      const edge = edgeOf(high);
      const pose = moves.man(rig, manner, edge, CALM);
      const at = feet(pose);
      expect(at.y, `${high} m`).toBeCloseTo(high, 1);
      expect(at.ahead, `${high} m`).toBeCloseTo(edge.ahead, 1);
      expect(pointing(body, pose).up).toBeCloseTo(level);
      expect(body.joint(HEAD, [0, 1.65, 0], pose)[1], `${high} m`).toBeGreaterThan(high + 0.25);
    }
  });

  test("has its gunner on both feet, on the ground or on a step", () => {
    const { rig, manner } = gunner();
    for (const high of HEIGHTS) {
      const edge = edgeOf(high);
      const step = moves.stepFor(edge);
      const { left, right } = moves.man(rig, manner, edge, CALM);
      expect(left.lift).toBeCloseTo(step);
      expect(right.lift).toBeCloseTo(step);
      // Behind a wreck he reaches up to it, as on the ledge in a trench.
      expect(step, `${high} m`).toBeCloseTo(high > 1.5 ? high - 1.3 : 0);
    }
  });

  test("has nobody stand inside the wall", () => {
    const { body, rig, manner } = gunner();
    for (const high of HEIGHTS) {
      const points = body.points(moves.man(rig, manner, edgeOf(high), CALM));
      for (const part of ["legs", "body"] as const) {
        const inside = points.filter(
          (p) => p.part === part && p.y < high - 0.05 && -p.z > WALL_AHEAD + 0.02,
        );
        expect(inside.length, `${high} m, ${part}`).toBe(0);
      }
    }
  });

  test("stays where it stands while the gunner turns to a target", () => {
    const { rig, manner } = gunner();
    for (const turn of [-0.7, -0.3, 0.3, 0.7]) {
      const edge = edgeOf(1.2, turn);
      const at = feet(moves.man(rig, manner, edge, CALM));
      expect(Math.hypot(at.x - edge.right, at.ahead - edge.ahead), `${turn}`).toBeLessThan(0.05);
    }
  });

  test("gets there little by little, and without a jump", () => {
    const { body, rig, manner } = gunner();
    const steps = 60;
    for (const high of HEIGHTS) {
      const edge = edgeOf(high);
      const all = Array.from({ length: steps + 1 }, (_, i) => {
        const pose = moves.mount(rig, manner, i / steps, edge, CALM);
        return { foot: feet(pose), head: body.joint(HEAD, [0, 2, 0], pose)[1] };
      });
      expect(all[0]?.head).toBeCloseTo(body.joint(HEAD, [0, 2, 0], moves.stand(rig, manner, 0))[1]);
      for (let i = 1; i <= steps; i++) {
        const [a, b] = [all[i - 1], all[i]];
        if (!a || !b) continue;
        const { x, y, ahead } = a.foot;
        const moved = Math.hypot(x - b.foot.x, y - b.foot.y, ahead - b.foot.ahead);
        expect(moved, `${high} m, ${i}`).toBeLessThan(0.14);
        expect(Math.abs(a.head - b.head), `${high} m, ${i}`).toBeLessThan(0.1);
      }
    }
  });

  test("stays up there while its gunner ducks behind it", () => {
    const { body, rig, manner } = gunner();
    for (const high of HEIGHTS) {
      const edge = edgeOf(high);
      const pose = moves.shelter(rig, manner, edge, { ...CALM, up: 1 });
      expect(feet(pose).y).toBeCloseTo(high, 1);
      const head = (p: Pose) => body.joint(HEAD, [0, 2, 0], p)[1];
      const before = head(moves.man(rig, manner, edge, CALM));
      expect(head(pose), `${high} m`).toBeLessThan(before - (high > 0.8 ? 0.2 : 0));
    }
  });
});

/** Everyone with a weapon that they hold while they fire it. */
const GUNNERS = MODELS.filter((model) => !MANNERS[model]?.planted);

describe.each(GUNNERS)("the weapon of the %s", (model) => {
  test("points at the target, whether standing, kneeling or lying", () => {
    const { body, rig, manner } = cast(model);
    for (const pose of [
      moves.aim(rig, manner, CALM),
      moves.kneel(rig, manner, { shot: { ago: 5, side: 0 }, seconds: 0 }),
      moves.prone(rig, manner, CALM),
    ]) {
      const { right, up } = pointing(body, pose);
      expect(Math.abs(right)).toBeLessThan(0.3);
      expect(Math.abs(up)).toBeLessThan(0.3);
    }
  });

  test("turns to a target off to the side, also on the run", () => {
    const { body, rig, manner } = cast(model);
    for (const side of [-0.9, -0.4, 0.4, 0.9]) {
      const shot = { ago: 0.2, side };
      for (const [name, pose] of [
        ["aim", moves.aim(rig, manner, { shot, seconds: 0 })],
        ["run", moves.run(rig, manner, 0.25, 4.2, shot)],
      ] as const) {
        const off = pointing(body, pose).right - side;
        expect(Math.abs(off), `${name} at ${side}`).toBeLessThan(0.45);
      }
    }
  });

  test("kicks when it fires", () => {
    const { rig, manner } = cast(model);
    const back = (ago: number) =>
      moves.aim(rig, manner, { shot: { ago, side: 0 }, seconds: 0 }).back;
    expect(back(0.03)).toBeGreaterThan(back(0) + 0.01);
    expect(back(0.03)).toBeGreaterThan(back(0.5) + 0.01);
  });
});

describe.each(MODELS)("the arms of the %s", (model) => {
  /** Everything it does, except for lying dead. */
  function* doings(): Generator<[name: string, pose: Pose]> {
    const { rig, manner } = cast(model);
    for (const side of [-1.2, -0.6, -0.2, 0, 0.2, 0.6, 1.2]) {
      const moment = { shot: { ago: 0.05, side }, seconds: 0 };
      yield [`aim at ${side}`, moves.aim(rig, manner, moment)];
      yield [`kneel at ${side}`, moves.kneel(rig, manner, moment)];
      yield [`prone at ${side}`, moves.prone(rig, manner, moment)];
    }
    const [running, kneeling] = [
      moves.run(rig, manner, 0.2, 3, NO_SHOT),
      moves.kneel(rig, manner, CALM),
    ];
    for (const t of times(12)) {
      yield [`get down ${t}`, mix(running, kneeling, t)];
      yield [`stand ${t}`, moves.stand(rig, manner, t * 14)];
      yield [`run ${t}`, moves.run(rig, manner, t, 4.2, NO_SHOT)];
      yield [`shoot on the run ${t}`, moves.run(rig, manner, t, 4.2, { ago: 0.1, side: 0.8 })];
      yield [`duck ${t}`, moves.duck(rig, manner, t, 2.5, NO_SHOT)];
      yield [`crawl ${t}`, moves.crawl(rig, manner, t)];
      yield [`huddle ${t}`, moves.huddle(rig, manner, t * 5)];
      if (!manner.setsUp) continue;
      yield [`set up ${t}`, moves.mount(rig, manner, t, "down", CALM)];
      yield [`set up lying ${t}`, moves.mount(rig, manner, t, "lying", CALM)];
    }
  }

  test("reach the weapon with both hands, whatever it does", () => {
    const { body, rig } = cast(model);
    const { leftArm: left, rightArm: right } = rig;
    for (const [name, pose] of doings()) {
      for (const [arm, bone] of [
        [left, LEFT_ARM],
        [right, RIGHT_ARM],
      ] as const) {
        const apart = (a: number, b: number, at: readonly [number, number, number]) => {
          const [p, q] = [body.joint(bone + a, at, pose), body.joint(bone + b, at, pose)];
          return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
        };
        // The hand is always on the weapon. The arm has to get that far.
        expect(apart(1, 2, arm.wrist), `wrist, ${name}`).toBeLessThan(0.02);
        expect(apart(0, 1, arm.elbow), `elbow, ${name}`).toBeLessThan(0.001);
      }
    }
  });

  test("bring the weapon to exactly where it aims", () => {
    const { body, rig, manner } = cast(model);
    // That one stands on the ground.
    if (manner.planted) return;
    const { muzzle } = rig;
    const behind = [muzzle[0], muzzle[1], muzzle[2] + 0.5] as const;
    const shot = { ago: 5, side: 0 };
    for (const pose of [
      moves.aim(rig, manner, { shot, seconds: 0 }),
      moves.kneel(rig, manner, { shot, seconds: 0 }),
      moves.prone(rig, manner, { shot, seconds: 0 }),
    ]) {
      const [from, to] = [body.joint(WEAPON, behind, pose), body.joint(WEAPON, muzzle, pose)];
      expect(Math.abs(to[0] - from[0]) / 0.5).toBeLessThan(0.04);
      expect(Math.abs(to[1] - from[1]) / 0.5).toBeLessThan(0.04);
    }
  });
});

test("a pair of steps ends as it began", () => {
  const { rig, manner } = cast("rifleman");
  const [a, b] = [0.2, 3.2].map((phase) => moves.run(rig, manner, phase, 4, NO_SHOT));
  expect(a?.left.ahead).toBeCloseTo(b?.left.ahead ?? 9, 6);
  expect(a?.up).toBeCloseTo(b?.up ?? 9, 6);
});
