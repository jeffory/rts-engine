import { describe, expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import type { Situation } from "../figures.ts";
import { Creature } from "./creature.ts";
import type { Pose } from "./pose.ts";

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

/** One that can be told what goes on around it for some time. */
class Actor {
  readonly creature: Creature;
  readonly seen: Pose[] = [];

  constructor(id = 0, size = 1) {
    this.creature = new Creature(id, size);
  }

  live(seconds: number, speed = 0, around: Partial<Situation> = {}): this {
    for (let t = 0; t < seconds - 1e-9; t += FRAME) {
      this.creature.advance(speed * FRAME, { ...CALM, ...around }, FRAME);
      this.seen.push(this.creature.pose());
    }
    return this;
  }
}

const tips = ({ arms }: Pose) => arms.map(({ up }) => up);

describe("what a creature does", () => {
  test("follows from how fast it moves", () => {
    expect(new Actor().live(1).creature.doing).toBe("wait");
    expect(new Actor().live(1, 7.8).creature.doing).toBe("run");
    expect(new Actor().live(1, 7.8).live(1).creature.doing).toBe("wait");
  });

  test("is to keep its blades up for a while after a blow", () => {
    const actor = new Actor().live(1);
    actor.creature.fire(0);
    expect(actor.live(0.2).creature.doing).toBe("strike");
    expect(actor.live(1).creature.doing).toBe("threaten");
    expect(Math.min(...tips(actor.creature.pose()))).toBeGreaterThan(1.2);
    expect(actor.live(3).creature.doing).toBe("wait");
  });

  test("does not flicker when others push it about a little", () => {
    const actor = new Actor().live(1);
    for (let i = 0; i < 30; i++) actor.live(0.05, 0.5).live(0.05, 0);
    expect(actor.creature.doing).toBe("wait");
  });

  test("never jumps from one frame to the next", () => {
    const actor = new Actor().live(0.5).live(1, 7.8).live(0.7).live(0.5, 2);
    actor.creature.fire(0.2);
    actor.live(0.4, 7.8);
    actor.creature.fire(-0.2);
    actor.live(1);
    actor.seen.slice(1).forEach((pose, i) => {
      const before = actor.seen[i] as Pose;
      expect(Math.abs(pose.up - before.up), `frame ${i}`).toBeLessThan(0.05);
      // A blow is the fastest thing it does.
      expect(Math.abs(pose.pitch - before.pitch), `frame ${i}`).toBeLessThan(0.13);
      pose.front.forEach(({ ahead, up }, side) => {
        const { ahead: from = 9, up: low = 9 } = before.front[side] ?? {};
        // At most three times as fast as the ground goes by.
        expect(Math.abs(ahead - from), `frame ${i}`).toBeLessThan(0.4);
        expect(Math.abs(up - low), `frame ${i}`).toBeLessThan(0.16);
      });
    });
  });

  test("goes backwards with its legs going backwards", () => {
    const actor = new Actor().live(1, 5);
    const phase = () => actor.creature.pose().front.map(({ ahead }) => ahead);
    const before = phase();
    actor.live(0.1, 5);
    const between = phase();
    actor.live(0.1, -5);
    phase().forEach((ahead, side) => {
      expect(ahead).toBeCloseTo(before[side] ?? 9, 1);
    });
    expect(Math.abs((between[0] ?? 0) - (before[0] ?? 0))).toBeGreaterThan(0.1);
  });

  test("takes larger steps if it is larger, so that its feet do not slide", () => {
    const ground: Situation["ground"] = (_right, ahead) => 0.2 * Math.abs(ahead);
    const small = new Actor(0).live(1.3, 3, { ground }).creature;
    const large = new Actor(0, 2).live(1.3, 6, { ground }).creature;
    expect(large.pose()).toEqual(small.pose());
  });

  test("stops while the battle is paused", () => {
    const { creature } = new Actor().live(0.4, 5);
    const before = creature.pose();
    creature.advance(0, CALM, 0);
    expect(creature.pose()).toEqual(before);
  });

  test("is not in time with the others", () => {
    const [a, b] = [new Actor(1).live(1, 7.8), new Actor(2).live(1, 7.8)];
    const ahead = ({ creature }: Actor) => creature.pose().front[0].ahead;
    expect(Math.abs(ahead(a) - ahead(b))).toBeGreaterThan(0.05);
  });
});

describe("a blow", () => {
  test("comes from the side where the enemy is", () => {
    const lowered = (bearing: number) => {
      const actor = new Actor().live(1);
      actor.creature.fire(bearing);
      actor.live(1);
      actor.creature.fire(bearing);
      const [left = 9, right = 9] = tips(actor.live(0.22).creature.pose());
      return right < left - 0.5 ? "right" : left < right - 0.5 ? "left" : "both";
    };
    expect(lowered(0.9)).toBe("right");
    expect(lowered(-0.9)).toBe("left");
  });

  test("is not always the same if the enemy is in front", () => {
    const actor = new Actor().live(1);
    const seen = new Set<string>();
    for (let i = 0; i < 6; i++) {
      actor.creature.fire(0);
      const [left = 9, right = 9] = tips(actor.live(0.22).creature.pose());
      seen.add(`${left < 1} ${right < 1}`);
      actor.live(0.6);
    }
    expect(seen.size).toBe(3);
  });

  test("does not stop the legs", () => {
    const [calm, fighting] = [new Actor().live(1, 7.8), new Actor().live(1, 7.8)];
    fighting.creature.fire(0);
    calm.live(0.2, 7.8);
    fighting.live(0.2, 7.8);
    expect(fighting.creature.doing).toBe("strike");
    expect(fighting.creature.pose().front).toEqual(calm.creature.pose().front);
  });
});

describe("the ground", () => {
  /** An edge 1.6 m high, right in front. */
  const edge: Situation["ground"] = (_right, ahead) => (ahead > 0.3 ? -1.6 : 0);

  test("makes it go down head first where there is a trench ahead", () => {
    const pose = new Actor().live(0.5, 4, { ground: edge }).creature.pose();
    expect(pose.climb).toBeLessThan(-0.6);
    // It does not stand on its head.
    expect(pose.climb).toBeGreaterThan(-1.1);
    const out = new Actor().live(0.5, 4, { ground: (r, a) => -edge(r, a) }).creature.pose();
    expect(out.climb).toBeCloseTo(-pose.climb, 5);
  });

  test("tilts it little by little", () => {
    const actor = new Actor().live(0.5, 7.8).live(0.3, 7.8, { ground: edge });
    const climbs = actor.seen.map(({ climb }) => climb);
    climbs.slice(1).forEach((climb, i) => {
      expect(Math.abs(climb - (climbs[i] ?? 9))).toBeLessThan(0.2);
    });
  });

  test("beside it only counts if it is not a wall", () => {
    const wall = new Actor().live(0.5, 0, { ground: (right) => (right > 0.3 ? 1.6 : 0) });
    expect(wall.creature.pose().bank).toBeCloseTo(0, 6);
    const slope = new Actor().live(0.5, 0, { ground: (right) => 0.2 * right });
    expect(slope.creature.pose().bank).toBeCloseTo(0.2, 2);
  });
});

describe("dying", () => {
  const ways = (speed: number, around: Partial<Situation> = {}) =>
    new Set(
      Array.from({ length: 9 }, (_, id) => {
        const situation = { ...CALM, ...around };
        const { up, roll, front } = new Actor(id).live(0.5, speed).creature.die(situation)(5);
        const over = Math.abs(roll) > 2 ? "over" : "";
        return `${over} ${up.toFixed(2)} ${Math.max(front[0].x, front[1].x).toFixed(1)}`;
      }),
    );

  test("starts from what it was doing", () => {
    const { creature } = new Actor().live(0.7, 7.8);
    const last = creature.pose();
    expect(creature.die(CALM)(0)).toEqual(last);
  });

  test("differs, and also between running and standing", () => {
    expect(ways(7.8).size).toBe(2);
    expect(ways(0).size).toBe(2);
    expect(new Set([...ways(7.8), ...ways(0)]).size).toBe(3);
  });

  test("in a trench has only one way that fits", () => {
    expect(ways(7.8, { dugIn: true }).size).toBe(1);
  });

  test("leaves it lying along the slope", () => {
    const dead = new Actor().live(0.5).creature.die({ ...CALM, ground: (_r, a) => 0.25 * a })(5);
    expect(dead.climb).toBeCloseTo(0.25, 5);
  });
});
