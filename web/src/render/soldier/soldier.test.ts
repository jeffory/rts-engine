import { beforeAll, describe, expect, test } from "vitest";
import { Gun, Role } from "../../sim/snapshot.ts";
import type { AtDoor, Situation } from "../figures.ts";
import { carry, loadGeometry } from "../testing.ts";
import { LOADED, wornBy } from "./kit.ts";
import { MANNERS, strideAt } from "./moves.ts";
import { bend, boneNumbers, type Pose } from "./pose.ts";
import { giveJoints, type Rig, WEAPON } from "./rig.ts";
import { Soldier } from "./soldier.ts";
import { MODELS } from "./testing.ts";
import {
  RELEASE_SECONDS,
  THROW_SECONDS,
  UNDER_RELEASE_SECONDS,
  UNDER_THROW_SECONDS,
} from "./throw-moves.ts";

const FRAME = 1 / 60;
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
};
const rigs = new Map<string, Rig>();
beforeAll(async () => {
  for (const model of MODELS) {
    rigs.set(model, giveJoints(model, await loadGeometry(model)));
  }
});

/** Somebody who can be told what goes on around them for some time. */
class Actor {
  readonly soldier: Soldier;
  readonly seen: Pose[] = [];

  constructor(model = "rifleman", id = 0) {
    const [rig, manner] = [rigs.get(model), MANNERS[model]];
    if (!rig || !manner) throw new Error(model);
    this.soldier = new Soldier(id, rig, manner);
  }

  /** `speed` is in metres per second, backwards if negative. */
  live(seconds: number, speed = 0, around: Partial<Situation> = {}): this {
    for (let t = 0; t < seconds - 1e-9; t += FRAME) {
      this.soldier.advance(speed * FRAME, { ...CALM, ...around }, FRAME);
      this.seen.push(this.soldier.pose());
    }
    return this;
  }

  get doing(): string {
    return this.soldier.doing;
  }
}

describe("what a soldier does", () => {
  test("follows from how fast it moves and how much it is shot at", () => {
    const doing = (speed: number, around: Partial<Situation>) =>
      new Actor().live(1, speed, around).doing;
    expect(doing(0, {})).toBe("stand");
    expect(doing(4.2, {})).toBe("run");
    expect(doing(2.5, { suppressed: true })).toBe("duck");
    expect(doing(0, { suppressed: true })).toBe("kneel");
    expect(doing(0, { suppressed: true, pinned: true })).toBe("prone");
    expect(doing(1.4, { suppressed: true, pinned: true })).toBe("crawl");
  });

  test("at a door that it clears is never to just stand there", () => {
    const at = (more: Partial<AtDoor>): Partial<Situation> => ({
      door: {
        ...{ role: Role.Beside, out: 0, aside: 1, before: 0.8, at: "wall", braces: false },
        ...more,
      },
    });
    const doing = (more: Partial<AtDoor>, speed = 0) => new Actor().live(1, speed, at(more)).doing;
    expect(doing({})).toBe("press");
    expect(doing({ braces: true })).toBe("shield");
    // The others are further along the wall, and look out for all of them.
    for (const aside of [2.5, -3.2]) {
      expect(["aim", "kneel"]).toContain(doing({ aside }));
      expect(doing({ aside, braces: true })).toBe("shield");
    }
    expect(["aim", "kneel"]).toContain(doing({ at: "away" }));
    expect(doing({}, 4)).toBe("run");
    expect(doing({ role: Role.Inside }, 4)).toBe("storm");
    expect(doing({ role: Role.Inside })).toBe("aim");
  });

  test("in the door is to lean round its post for a shot, and back", () => {
    const door: AtDoor = {
      ...{ role: Role.Doorway, out: 0, aside: 0.9, before: 0.8 },
      ...{ at: "post", braces: false },
    };
    const actor = new Actor().live(1, 0, { door });
    expect(actor.doing).toBe("press");
    actor.soldier.fire(0);
    expect(actor.live(0.3, 0, { door }).doing).toBe("lean");
    expect(actor.live(1.5, 0, { door }).doing).toBe("press");
  });

  test("next to a blast is to let go of the weapon at once, until that is over", () => {
    const actor = new Actor().live(1, 0, { pinned: true, dazed: true });
    expect(actor.doing).toBe("reel");
    expect(actor.seen[Math.round(0.25 / FRAME)]?.cover).toBeGreaterThan(0.9);
    expect(actor.live(1.5, 0, { suppressed: true }).doing).toBe("kneel");
    expect(actor.seen.at(-1)?.cover).toBe(0);
  });

  test("throws with a low arm if it is told to", () => {
    const actor = new Actor().live(0.5);
    actor.soldier.throw(0, "under");
    const poses = actor.live(UNDER_THROW_SECONDS + 0.5).seen;
    // Hanging down is half a turn.
    const release = poses[Math.round((0.5 + UNDER_RELEASE_SECONDS) / FRAME)];
    expect(release?.swing).toBeGreaterThan(1.8);
    expect(poses.at(-1)?.throws).toBe(0);
  });

  test("in a trench is never to lie down", () => {
    const pinned = { suppressed: true, pinned: true, dugIn: true };
    expect(new Actor().live(1, 0, pinned).doing).toBe("huddle");
    expect(new Actor().live(1, 1.3, pinned).doing).toBe("duck");
  });

  test("is to dig when it has work, but only on the spot", () => {
    expect(new Actor("engineer").live(1, 0, { working: true }).doing).toBe("dig");
    expect(new Actor("engineer").live(1, 2, { working: true }).doing).toBe("run");
    // Without a shovel it stands by.
    expect(new Actor("rifleman").live(1, 0, { working: true }).doing).toBe("stand");
  });

  test("does not flicker when others push it about a little", () => {
    const actor = new Actor().live(1);
    for (let i = 0; i < 30; i++) actor.live(0.05, 0.5).live(0.05, 0);
    expect(actor.doing).toBe("stand");
  });
});

describe.each(["minigunner", "mortar"])("the %s", (model) => {
  const [half, ready, packing] = [
    { gun: Gun.settingUp, gunUp: 0.5 },
    { gun: Gun.ready, gunUp: 1 },
    { gun: Gun.packingUp, gunUp: 0.5 },
  ];

  test("is seen to do with the gun what the simulation says", () => {
    const actor = new Actor(model).live(1, 4);
    expect(actor.live(1).doing).toBe("stand");
    expect(actor.live(0.5, 0, half).doing).toBe("mount");
    expect(actor.live(0.5, 0, ready).doing).toBe("ready");
    // Also after a shot, and under fire.
    actor.soldier.fire(0);
    expect(actor.live(0.5, 0, { ...ready, suppressed: true }).doing).toBe("ready");
    expect(actor.live(0.5, 0, packing).doing).toBe("mount");
    expect(actor.live(0.5, 4).doing).toBe("run");
  });

  test("goes down with the gun only as far as it is set up", () => {
    const up = (gunUp: number) =>
      new Actor(model).live(1, 0, { gun: Gun.settingUp, gunUp }).soldier.pose().up;
    const [few, some, most] = [up(0.02), up(0.3), up(0.95)];
    expect(some).toBeLessThan(few - 0.1);
    expect(most).toBeLessThan(few - 0.3);
  });

  test("keeps its head down when pinned", () => {
    const pinned = { ...ready, suppressed: true, pinned: true };
    expect(new Actor(model).live(1, 0, { ...pinned, dugIn: true }).doing).toBe("huddle");
    const open = new Actor(model).live(1, 0, pinned);
    expect(open.doing).toBe("prone");
    const { bipod, planted } = open.soldier.pose();
    expect(bipod + planted).toBe(1);
  });

  test("goes on with it when pinned in the open", () => {
    for (const gun of [half, packing]) {
      const actor = new Actor(model).live(1, 0, { ...gun, suppressed: true, pinned: true });
      expect(actor.doing).toBe("mount");
    }
  });

  test("does not lie down with it in a trench", () => {
    for (const gun of [half, ready, packing]) {
      const actor = new Actor(model).live(1, 0, { ...gun, dugIn: true });
      expect(Math.max(...actor.seen.map(({ pitch }) => pitch))).toBeLessThan(1);
    }
  });

  test("moves smoothly from one to the next", () => {
    const actor = new Actor(model).live(0.5, 4);
    for (const [from, to, gun] of [
      [0, 1, Gun.settingUp],
      [1, 1, Gun.ready],
      [1, 0, Gun.packingUp],
    ] as const) {
      for (let t = 0; t < 1.5; t += FRAME) {
        actor.live(FRAME, 0, { gun, gunUp: from + ((to - from) * t) / 1.5 });
      }
    }
    actor.live(0.5, 4);
    for (let i = 1; i < actor.seen.length; i++) {
      const [a, b] = [actor.seen[i - 1], actor.seen[i]];
      if (!a || !b) continue;
      expect(Math.abs(a.up - b.up), `hips, frame ${i}`).toBeLessThan(0.09);
      expect(Math.abs(a.pitch - b.pitch), `body, frame ${i}`).toBeLessThan(0.2);
    }
  });
});

describe("a minigunner at an edge", () => {
  const model = "minigunner";
  const wall = { rests: true, ground: (_: number, ahead: number) => (ahead > 0.5 ? 1.3 : 0) };
  const [half, ready] = [
    { gun: Gun.settingUp, gunUp: 0.5, ...wall },
    { gun: Gun.ready, gunUp: 1, ...wall },
  ];

  test("puts the gun on it instead of lying down", () => {
    for (const [gun, doing] of [
      [half, "mount"],
      [ready, "ready"],
    ] as const) {
      const actor = new Actor(model).live(1, 0, gun);
      expect(actor.doing).toBe(doing);
      expect(Math.max(...actor.seen.map(({ pitch }) => pitch))).toBeLessThan(1);
    }
    const { rest, restHigh } = new Actor(model).live(1, 0, ready).soldier.pose();
    expect([rest, restHigh]).toEqual([1, 1.3]);
  });

  test("stands on a step if it is high, which is there only as long as the gun is up", () => {
    // A trench that is too narrow for a ledge.
    const deep = (_: number, ahead: number) => (ahead > 0.5 ? 2.3 : 0);
    const actor = new Actor(model).live(1, 0, { ...ready, dugIn: true, ground: deep });
    const { high = 0, ahead = 0, right } = actor.soldier.step ?? {};
    expect(high).toBeCloseTo(1);
    expect([right, ahead.toFixed(1)]).toEqual([0, "0.5"]);
    expect(actor.live(1).soldier.step).toBeUndefined();
    expect(new Actor(model).live(1, 0, ready).soldier.step).toBeUndefined();
  });

  test("ducks behind it when pinned, and leaves the gun up there", () => {
    const actor = new Actor(model).live(1, 0, { ...ready, suppressed: true, pinned: true });
    expect(actor.doing).toBe("huddle");
    expect(actor.soldier.pose().rest).toBe(1);
  });

  test("lies down after all once the edge is gone", () => {
    const actor = new Actor(model).live(1, 0, ready);
    actor.live(1, 0, { ...ready, ground: () => 0 });
    expect(actor.soldier.pose().pitch).toBeGreaterThan(1);
  });
});

describe("a shot", () => {
  test("brings the weapon up quickly, and it stays up for a while", () => {
    const actor = new Actor().live(1);
    const low = actor.soldier.pose().raise;
    actor.soldier.fire(0);
    expect(actor.live(0.15).doing).toBe("aim");
    expect(actor.soldier.pose().raise).toBeGreaterThan(low + 0.4);
    expect(actor.live(1.8).doing).toBe("aim");
    expect(actor.live(3).doing).toBe("stand");
  });

  test("off to the side turns the back there", () => {
    const twist = (side: number) => {
      const actor = new Actor().live(1);
      actor.soldier.fire(side);
      return actor.live(0.3).soldier.pose().twist;
    };
    expect(twist(0.8)).toBeGreaterThan(twist(-0.8) + 0.8);
  });

  test("keeps the weapon on the target while the body turns", () => {
    const actor = new Actor().live(1);
    actor.soldier.fire(0.8);
    const aside = actor.live(0.4).soldier.pose().twist;
    const facing = actor.live(0.4, 0, { heading: 0.8 }).soldier.pose().twist;
    expect(facing).toBeLessThan(aside - 0.4);
    // Nearly south from the east and from the west is almost the same.
    const other = new Actor().live(1, 0, { heading: 3.1 });
    other.soldier.fire(-3.1);
    const across = other.live(0.4, 0, { heading: 3.1 }).soldier.pose().twist;
    expect(Math.abs(across - facing)).toBeLessThan(0.1);
  });

  test("on the run does not stop the legs", () => {
    const actor = new Actor().live(1, 4);
    actor.soldier.fire(0);
    expect(actor.live(0.2, 4).doing).toBe("run");
  });
});

describe("a throw", () => {
  const PINNED = { suppressed: true, pinned: true };
  const ON_LEDGE = { dugIn: true, ledge: { climbed: 1, up: 1, wall: 0, below: false } };

  test("is over in time, and the arm is out when it lets go", () => {
    for (const around of [{}, { suppressed: true }, PINNED, ON_LEDGE, { ...ON_LEDGE, ...PINNED }]) {
      const actor = new Actor().live(1, 0, around);
      const before = actor.doing;
      actor.soldier.throw(0);
      const { throws, swing } = actor.live(RELEASE_SECONDS, 0, around).soldier.pose();
      expect([actor.doing, throws]).toEqual(["throw", 1]);
      expect(swing).toBeCloseTo(0, 0);
      actor.live(THROW_SECONDS - RELEASE_SECONDS + 1, 0, around);
      expect([actor.doing, actor.soldier.pose().throws]).toEqual([before, 0]);
    }
  });

  test("on the run does not stop the legs, and nobody throws while they crawl", () => {
    const actor = new Actor().live(1, 4);
    actor.soldier.throw(0);
    expect(actor.live(RELEASE_SECONDS, 4).doing).toBe("run");
    expect(actor.soldier.pose().throws).toBe(1);
    const low = new Actor().live(1, 1.4, PINNED);
    low.soldier.throw(0);
    expect(low.live(0.3, 1.4, PINNED).doing).toBe("duck");
    expect(low.live(THROW_SECONDS, 1.4, PINNED).doing).toBe("crawl");
  });

  test("brings those who lie up on one knee, and no further", () => {
    const actor = new Actor().live(1, 0, PINNED);
    actor.soldier.throw(0);
    const { up, pitch } = actor.live(RELEASE_SECONDS, 0, PINNED).soldier.pose();
    expect(up).toBeCloseTo(-0.41, 1);
    expect(pitch).toBeLessThan(0.3);
    actor.live(2, 0, PINNED);
    for (let i = 61; i < actor.seen.length; i++) {
      const [a, b] = [actor.seen[i - 1], actor.seen[i]];
      if (!a || !b) continue;
      expect(Math.abs(a.up - b.up), `hips, frame ${i}`).toBeLessThan(0.09);
      expect(Math.abs(a.pitch - b.pitch), `body, frame ${i}`).toBeLessThan(0.2);
    }
  });

  test("turns them to the target, and back again", () => {
    const actor = new Actor().live(1);
    actor.soldier.throw(2.5);
    expect(actor.live(RELEASE_SECONDS).soldier.turned).toBeCloseTo(2.5, 1);
    expect(actor.live(3).soldier.turned).toBe(0);
  });

  test("keeps the head of whoever is pinned in a trench below its edge", () => {
    const around = { ...ON_LEDGE, ...PINNED };
    const actor = new Actor().live(1, 0, around);
    actor.soldier.throw(0);
    actor.live(THROW_SECONDS, 0, around);
    expect(Math.max(...actor.seen.slice(60).map(({ up }) => up))).toBeLessThan(-0.55);
  });

  test("is not for those whose gun is set up", () => {
    for (const model of ["minigunner", "mortar"]) {
      const gun = { gun: Gun.ready, gunUp: 1 };
      const actor = new Actor(model).live(1, 0, gun);
      actor.soldier.throw(0);
      expect(actor.live(RELEASE_SECONDS, 0, gun).doing).toBe("ready");
      expect(actor.soldier.pose().throws).toBe(0);
    }
  });
});

describe("the picture", () => {
  test("changes smoothly, whatever happens", () => {
    const actor = new Actor();
    const pinned = { suppressed: true, pinned: true };
    actor.live(1).live(1, 4.2).live(0.1, 2.5, { suppressed: true });
    actor.live(0.2, 0, pinned).live(0.1).live(2, 1.4, pinned).live(0.7, 0, pinned);
    actor.soldier.fire(0.5);
    actor.live(1).live(1, 4.2);
    for (let i = 1; i < actor.seen.length; i++) {
      const [a, b] = [actor.seen[i - 1], actor.seen[i]];
      if (!a || !b) continue;
      // Per frame: 9 cm for the hips, and a tenth of a turn for the body.
      expect(Math.abs(a.up - b.up), `hips, frame ${i}`).toBeLessThan(0.09);
      expect(Math.abs(a.pitch - b.pitch), `body, frame ${i}`).toBeLessThan(0.2);
    }
  });

  test("goes down by way of the knees", () => {
    const actor = new Actor().live(1);
    actor.live(1, 0, { suppressed: true, pinned: true });
    const halfway = actor.seen.find(({ up }) => up < -0.38);
    // The hips are as low as when kneeling, and the back is not down yet.
    expect(halfway?.pitch).toBeLessThan(0.4);
    expect(actor.soldier.pose().pitch).toBeGreaterThan(1.3);
  });

  test("steps with the ground that goes by", () => {
    const actor = new Actor().live(2, 4);
    const before = actor.soldier.pose();
    // One whole pair of steps later.
    actor.soldier.advance(strideAt(4), CALM, strideAt(4) / 4);
    expect(actor.soldier.pose().left.ahead).toBeCloseTo(before.left.ahead, 2);
    // Backwards, the feet go the other way.
    actor.soldier.advance(-0.3, CALM, 0.3 / 4);
    const back = actor.soldier.pose();
    actor.soldier.advance(0.3, CALM, 0.3 / 4);
    expect(actor.soldier.pose().left.ahead).toBeCloseTo(before.left.ahead, 1);
    expect(back.left.ahead).not.toBeCloseTo(before.left.ahead, 1);
  });

  test("stands still while the battle is paused", () => {
    const actor = new Actor().live(0.3, 4).live(0.1);
    const before = actor.soldier.pose();
    actor.soldier.advance(0, { ...CALM, pinned: true }, 0);
    expect(actor.soldier.pose()).toEqual(before);
  });

  test("is right at once after a jump in time", () => {
    const actor = new Actor().live(0.5, 4);
    actor.soldier.advance(0, { ...CALM, suppressed: true, pinned: true }, 12);
    expect(actor.soldier.pose().pitch).toBeGreaterThan(1.3);
  });

  test("does not start from a pose that nobody has seen", () => {
    // Out of view, poses are not worked out.
    const { soldier } = new Actor().live(0.5);
    for (let i = 0; i < 60; i++) soldier.advance(0.07, CALM, FRAME);
    for (let i = 0; i < 3; i++) soldier.advance(0, { ...CALM, pinned: true }, FRAME);
    expect(soldier.pose().pitch).toBeGreaterThan(1.3);
  });

  test("differs from one soldier to the next", () => {
    const [a, b] = [0, 1].map((id) => new Actor("rifleman", id).live(1, 4).soldier.pose());
    expect(a?.left.ahead).not.toBeCloseTo(b?.left.ahead ?? 0, 1);
  });
});

describe("dying", () => {
  const dead = (id: number, around: Partial<Situation> = {}) =>
    new Actor("rifleman", id).live(0.5, 4.2).soldier.die({ ...CALM, ...around })(10);

  test("starts from what it was doing", () => {
    const { soldier } = new Actor().live(0.7, 4.2);
    expect(soldier.die(CALM)(0)).toEqual(soldier.pose());
  });

  test("is not the same for everyone, and leaves them lying down", () => {
    const poses = [0, 1, 2].map((id) => dead(id));
    expect(new Set(poses.map((pose) => JSON.stringify(pose))).size).toBe(3);
    for (const { pitch } of poses) expect(Math.abs(pitch)).toBeGreaterThan(1);
  });

  test("in a trench leaves no room for that", () => {
    for (const id of [0, 1, 2]) {
      expect(Math.abs(dead(id, { dugIn: true }).pitch)).toBeLessThan(1);
    }
  });
});

describe("on the ledge in a trench, a soldier", () => {
  const UP = { climbed: 1, up: 1, wall: 0, below: false };
  const on = { dugIn: true, ledge: UP };
  const pinned = { ...on, suppressed: true, pinned: true };

  test("looks out, shoots over the edge, and goes below it under fire", () => {
    expect(new Actor().live(1, 0, on).doing).toBe("watch");
    expect(new Actor().live(1, 0, { ...on, suppressed: true }).doing).toBe("hide");
    expect(new Actor().live(1, 0, pinned).doing).toBe("hide");
    const actor = new Actor().live(1, 0, on);
    actor.soldier.fire(0);
    expect(actor.live(0.2, 0, on).doing).toBe("brace");
    expect(actor.live(4, 0, on).doing).toBe("watch");
  });

  test("holds only the weapon over it when pinned, and raises it in time for the shot", () => {
    const actor = new Actor().live(1, 0, pinned);
    actor.soldier.fire(0);
    expect(actor.live(0.2, 0, pinned).doing).toBe("blind");
    expect(actor.live(3, 0, pinned).doing).toBe("hide");
  });

  test("climbs while on the way up, and walks as elsewhere", () => {
    const half = { ...on, ledge: { ...UP, climbed: 0.5, up: 0.5 } };
    expect(new Actor().live(0.2, 0, half).doing).toBe("climb");
    expect(new Actor().live(0.5, 4, on).doing).toBe("run");
    expect(new Actor().live(0.5, 4, { dugIn: true }).doing).toBe("run");
  });

  test("turns to the wall to get up, and climbs down the way it wants to go", () => {
    const actor = new Actor().live(1, 0, { dugIn: true });
    const climb = (from: number, to: number) => {
      for (let i = 0; i <= 30; i++) {
        const climbed = from + ((to - from) * i) / 30;
        // The wall is to the right of where they look.
        const ledge = { ...UP, climbed, up: climbed, wall: 1.5 };
        actor.live(FRAME, 0, { ...on, ledge });
      }
      return actor.soldier.turned;
    };
    expect(climb(0.02, 0.98)).toBeGreaterThan(0.8);
    expect(actor.live(1, 0, { ...on, ledge: { ...UP, wall: 1.5 } }).soldier.turned).toBe(0);
    expect(Math.abs(climb(0.98, 0.02))).toBeLessThan(0.05);
  });

  test("ducks as long as a vehicle is above, even with a target", () => {
    const below = { ...on, ledge: { ...UP, below: true } };
    const actor = new Actor().live(1, 0, on);
    actor.soldier.fire(0);
    actor.live(0.3, 0, on);
    expect(actor.live(0.2, 0, below).doing).toBe("hide");
    expect(actor.live(0.2, 0, on).doing).toBe("brace");
  });

  test("ducks to reload now and then, and with a launcher after every shot", () => {
    const ducks = (model: string, shots: number) => {
      const actor = new Actor(model).live(1, 0, on);
      let count = 0;
      for (let i = 0; i < shots; i++) {
        actor.soldier.fire(0);
        if (actor.live(0.9, 0, on).doing === "hide") count++;
        actor.live(1, 0, on);
      }
      return count;
    };
    expect(ducks("rifleman", 10)).toBe(2);
    expect(ducks("launcher", 3)).toBe(3);
  });

  test("has no rocket in the launcher from the shot until it has reloaded", () => {
    const [rig, manner] = [rigs.get("launcher"), MANNERS.launcher];
    if (!rig || !manner) throw new Error("there is no launcher");
    const wears = wornBy(0, "launcher");
    const soldier = new Soldier(0, rig, manner, wears);
    const live = (seconds: number) => {
      for (let t = 0; t < seconds; t += FRAME) soldier.advance(0, CALM, FRAME);
      return soldier.wears;
    };
    expect(live(1)).toBe(wears);
    soldier.fire(0);
    expect(soldier.wears).toBe(wears - LOADED);
    expect(live(4)).toBe(wears - LOADED);
    // The next shot comes after 6.5 seconds.
    expect(live(2)).toBe(wears);
  });

  test("turns aside to hide and back again to shoot, but not in a jump", () => {
    for (const id of [0, 1, 2, 3, 4, 5]) {
      const actor = new Actor("rifleman", id).live(1, 0, on);
      let [most, before] = [0, 0];
      const turn = (around: Partial<Situation>) => {
        for (let t = 0; t < 1.5; t += FRAME) {
          const { turned } = actor.live(FRAME, 0, around).soldier;
          most = Math.max(most, Math.abs(turned - before));
          before = turned;
        }
        return Math.abs(before);
      };
      // Sideways, or with the back to the wall.
      expect(turn(pinned)).toBeGreaterThan(1);
      actor.soldier.fire(0);
      expect(turn(on)).toBeLessThan(0.05);
      expect(most).toBeLessThan(0.11);
    }
  });

  test("puts a mortar on the floor along the trench, and turns the tube to the target", () => {
    const floor = { climbed: 0, up: 0, below: false };
    for (const wall of [0, 2, -2.5]) {
      for (const off of [0, 0.4, Math.PI]) {
        const heading = wall + off;
        const around = { dugIn: true, heading, ledge: { ...floor, wall } };
        const actor = new Actor("mortar").live(0.5, 0, around);
        const { soldier } = actor;
        expect(soldier.turned).toBe(0);
        // It is along the trench before the plate goes to the ground.
        actor.live(1, 0, { ...around, gun: Gun.settingUp, gunUp: 0.3 });
        const set = soldier.turned;
        soldier.fire(heading);
        actor.live(1, 0, { ...around, gun: Gun.ready, gunUp: 1 });
        expect(soldier.doing).toBe("ready");
        expect(soldier.turned).toBeCloseTo(set, 1);
        const under = { ...around, suppressed: true, pinned: true, gun: Gun.ready, gunUp: 1 };
        expect(new Actor("mortar").live(1, 0, under).soldier.turned).toBeCloseTo(set, 1);
        const { stands } = rigs.get("mortar") ?? {};
        const right = Math.atan2(stands?.aside ?? 0, stands?.ahead ?? 1);
        // Neither on one ledge nor on the other.
        const tube = heading + soldier.turned + right - wall;
        expect(Math.abs(Math.cos(tube))).toBeLessThan(0.05);
        expect(Math.cos(soldier.turned + soldier.pose().across)).toBeCloseTo(1, 1);
      }
    }
  });

  describe("with the gun of a minigunner", () => {
    const model = "minigunner";
    const [half, ready] = [
      { ...on, gun: Gun.settingUp, gunUp: 0.5 },
      { ...on, gun: Gun.ready, gunUp: 1 },
    ];

    test("sets it up only once it is up there", () => {
      const ledge = (climbed: number) => ({ ...UP, climbed, up: climbed });
      const actor = new Actor(model);
      const begun = { ...half, gunUp: 0.1 };
      expect(actor.live(0.3, 0, { ...begun, ledge: ledge(0) }).doing).toBe("stand");
      expect(actor.live(0.3, 0, { ...begun, ledge: ledge(0.5) }).doing).toBe("climb");
      expect(actor.live(0.3, 0, half).doing).toBe("mount");
      expect(actor.live(0.3, 0, ready).doing).toBe("ready");
      actor.soldier.fire(0);
      expect(actor.live(0.3, 0, { ...ready, suppressed: true }).doing).toBe("ready");
      expect(actor.live(0.3, 0, { ...half, gun: Gun.packingUp }).doing).toBe("mount");
      expect(actor.live(0.3, 0, on).doing).toBe("watch");
    });

    test("stays on its feet with it", () => {
      const seen = new Actor(model).live(1, 0, half).live(1, 0, ready).seen;
      for (const { up, pitch } of seen) {
        expect(up).toBeGreaterThan(-0.2);
        expect(pitch).toBeLessThan(0.3);
      }
      expect(seen.at(-1)?.bipod).toBe(1);
    });

    test("goes below the edge like everybody else, with the legs still folded out", () => {
      for (const around of [pinned, { ...on, ledge: { ...UP, below: true } }]) {
        const actor = new Actor(model).live(1, 0, { ...ready, ...around });
        expect(actor.doing).toBe("hide");
        expect(actor.soldier.pose().bipod).toBe(1);
        expect(actor.live(1, 0, { ...half, ...around }).doing).toBe("hide");
      }
      const actor = new Actor(model).live(1, 0, { ...ready, ...pinned });
      actor.soldier.fire(0);
      expect(actor.live(0.3, 0, { ...ready, ...pinned }).doing).toBe("blind");
    });
  });

  describe("whose minigunner has the gun on the edge", () => {
    const model = "minigunner";
    const [LEDGE_M, WALL_M] = [1, 0.36];
    // The bank is 1.3 m above the ledge, and the floor of the trench is below it.
    const bank = (_: number, ahead: number) => (ahead > WALL_M ? 1.3 : -LEDGE_M);
    const rests = { ...on, rests: true, ground: bank };
    const ready = { ...rests, gun: Gun.ready, gunUp: 1 };
    /** Where the gun stands and points, seen from above and not turning with its gunner. */
    const gunOf = ({ soldier }: Actor) => {
      const { restRight, restAhead, restHigh, restAcross, rest } = soldier.pose();
      const way = Math.atan2(restRight, restAhead) + soldier.turned;
      return {
        way,
        far: Math.hypot(restRight, restAhead),
        restHigh,
        rest,
        points: restAcross + soldier.turned,
      };
    };

    test("puts it on the bank without a step or a way back", () => {
      const actor = new Actor(model).live(1, 0, ready);
      expect(actor.doing).toBe("ready");
      expect(gunOf(actor)).toMatchObject({ rest: 1, restHigh: 1.3 });
      expect(actor.soldier.step).toBeUndefined();
      const { left, right, side } = actor.soldier.pose();
      // The feet stay between the wall and the front of the ledge.
      for (const { ahead } of [left, right]) expect(Math.abs(ahead)).toBeLessThan(0.2);
      expect(side).toBe(0);
    });

    test("leaves it there while ducking, pointing where it did", () => {
      const actor = new Actor(model).live(1, 0, ready);
      const before = gunOf(actor);
      actor.live(1, 0, { ...ready, suppressed: true, pinned: true });
      expect(actor.doing).toBe("hide");
      expect(Math.abs(actor.soldier.turned)).toBeGreaterThan(1);
      const after = gunOf(actor);
      for (const key of ["way", "far", "restHigh", "rest", "points"] as const) {
        expect(after[key], key).toBeCloseTo(before[key], 5);
      }
      expect(actor.soldier.pose().cover).toBe(1);
      // To shoot, the hands are on it again.
      actor.soldier.fire(0);
      actor.live(0.5, 0, { ...ready, suppressed: true, pinned: true });
      expect([actor.doing, actor.soldier.pose().cover]).toEqual(["blind", 0]);
      expect(gunOf(actor).points).toBeCloseTo(0, 5);
    });

    test("brings it up there by and by", () => {
      const at = (gunUp: number) =>
        gunOf(new Actor(model).live(1, 0, { ...rests, gun: Gun.settingUp, gunUp })).rest;
      expect(at(0.1)).toBe(0);
      expect(at(0.75)).toBeGreaterThan(0.1);
      expect(at(0.75)).toBeLessThan(1);
      expect(at(1)).toBe(1);
    });

    test("holds it over the edge if the bank is gone", () => {
      const actor = new Actor(model).live(1, 0, { ...ready, ground: () => -LEDGE_M });
      expect([actor.doing, gunOf(actor).rest]).toEqual(["ready", 0]);
    });
  });

  test("points the weapon at the target even while turned aside", () => {
    const rig = rigs.get("rifleman");
    const muzzle = rig?.muzzle;
    if (!muzzle) throw new Error("no rifle");
    const bones = new Float32Array(boneNumbers(rig));
    for (const target of [-0.7, 0, 0.7]) {
      const { soldier } = new Actor().live(1, 0, pinned);
      soldier.fire(target);
      for (let i = 0; i < 40; i++) soldier.advance(0, { ...CALM, ...pinned }, FRAME);
      bend(bones, 0, rig, soldier.pose(), () => 0);
      const front = carry(bones, WEAPON, muzzle);
      const back = carry(bones, WEAPON, [muzzle[0], muzzle[1], muzzle[2] + 1]);
      const points = Math.atan2(front[0] - back[0], back[2] - front[2]);
      expect(soldier.turned + points).toBeCloseTo(target, 0);
    }
  });
});

describe("the barrels of a minigun", () => {
  const ready = { gun: Gun.ready, gunUp: 1 };
  /** What they turn in each frame. */
  const turns = ({ seen }: Actor) =>
    seen.slice(1).map(({ spun }, i) => {
      const by = spun - (seen[i]?.spun ?? 0);
      return by < -Math.PI ? by + 2 * Math.PI : by;
    });
  /** Shoots like the game does: so many shots, a tenth of a second apart. */
  const burst = (actor: Actor, shots: number) => {
    for (let i = 0; i < shots; i++) {
      actor.soldier.fire(0);
      actor.live(0.1, 0, ready);
    }
    return actor;
  };

  test("stand still until it fires, and get up to speed at once", () => {
    const actor = new Actor("minigunner").live(1, 0, ready);
    expect(Math.max(...turns(actor))).toBe(0);
    actor.seen.length = 0;
    const all = turns(burst(actor, 12));
    expect(all[3]).toBeLessThan((all[30] ?? 0) * 0.5);
    expect(all[20]).toBeCloseTo(all[60] ?? 0, 5);
    // More than two turns per second.
    expect((all[60] ?? 0) / FRAME).toBeGreaterThan(2 * 2 * Math.PI);
  });

  test("run down after the last shot, and then stand still", () => {
    const actor = burst(new Actor("minigunner").live(1, 0, ready), 12);
    actor.seen.length = 0;
    const all = turns(actor.live(2, 0, ready));
    for (let i = 1; i < all.length; i++) {
      expect(all[i]).toBeLessThanOrEqual((all[i - 1] ?? 0) + 1e-9);
    }
    expect(all[30]).toBeGreaterThan(0.02);
    expect(all.at(-1)).toBe(0);
  });

  test("never turn so far in a frame that they seem to stand still or go backwards", () => {
    const all = turns(burst(new Actor("minigunner").live(1, 0, ready), 20));
    const apart = (2 * Math.PI) / 5;
    expect(Math.max(...all)).toBeLessThan(apart / 3);
    expect(Math.min(...all)).toBeGreaterThanOrEqual(0);
  });

  test("turn on while the gunner goes from one pose to another, and stop when he dies", () => {
    const actor = burst(new Actor("minigunner").live(1, 0, ready), 5);
    actor.seen.length = 0;
    expect(Math.min(...turns(actor.live(0.3, 0, { ...ready, pinned: true })))).toBeGreaterThan(0.1);
    const { spun } = actor.soldier.pose();
    const fall = actor.soldier.die(CALM);
    for (const age of [0, 0.3, 5]) expect(fall(age).spun).toBe(spun);
  });

  test("are not there on other guns", () => {
    expect(Math.max(...turns(burst(new Actor("launcher").live(1, 0, ready), 5)))).toBe(0);
  });
});
