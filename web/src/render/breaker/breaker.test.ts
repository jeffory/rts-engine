import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import type { Situation } from "../figures.ts";
import { NUMBERS_PER_BONE } from "../joints.ts";
import { bent, carry, loadGeometry, thinned } from "../testing.ts";
import { Breaker, bend, IMPACT_SECONDS, type Pose, STILL_AFTER } from "./breaker.ts";
import { ARMS, BONES, FOOT, giveJoints, HAMMER, HAMMERS, HOMES, HOOD, LEGS } from "./rig.ts";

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
/** The soonest and the latest that it strikes again, by its weapon. */
const [SOONEST, LATEST] = [2.4, 4];
/** Where the deck of a tank begins, as seen from its middle. */
const TANK = { away: 2.6, high: 1.6 };
type Ground = (right: number, ahead: number) => number;

let geometry: THREE.BufferGeometry;
let sparse: THREE.BufferGeometry;
beforeAll(async () => {
  const whole = await loadGeometry("breaker");
  giveJoints(whole);
  // All that may touch the ground.
  geometry = thinned(whole, ({ y }, i) => y < 0.2 || i % 6 === 0);
  sparse = thinned(whole, (_, i) => i % 25 === 0);
});

function bonesIn(pose: Pose, ground: Ground = () => 0): Float32Array {
  const bones = new Float32Array(BONES * NUMBERS_PER_BONE);
  bend(bones, 0, pose, ground);
  return bones;
}
type Point = { bone: number; x: number; y: number; z: number };
const points = (pose: Pose, ground?: Ground): Point[] => bent(geometry, bonesIn(pose, ground));
/** How far anything moves between two poses. */
function moved(a: Pose, b: Pose): number {
  const [from, to] = [bent(sparse, bonesIn(a)), bent(sparse, bonesIn(b))];
  const far = from.map(({ x, y, z }, i) => {
    const { x: x2, y: y2, z: z2 } = to[i] as Point;
    return Math.hypot(x2 - x, y2 - y, z2 - z);
  });
  return Math.max(...far);
}
const lowest = (all: Point[]) => Math.min(...all.map(({ y }) => y));
const highest = (all: Point[]) => Math.max(...all.map(({ y }) => y));
const furthest = (all: Point[]) => Math.max(...all.map(({ z }) => -z));
const hammer = (all: Point[], side: number) => {
  const mine = (ARMS[side] ?? 0) + HAMMER;
  // Its lower half, and not the arm above it.
  return all.filter(
    ({ bone }, i) => bone === mine && geometry.getAttribute("position").getY(i) < 1,
  );
};

/** Goes straight ahead, and is seen in every frame. */
function live(
  breaker: Breaker,
  seconds: number,
  speed = 0,
  around: Partial<Situation> = {},
): Pose[] {
  const seen: Pose[] = [];
  for (let t = 0; t < seconds - 1e-9; t += FRAME) {
    breaker.advance(speed * FRAME, { ...CALM, ...around }, FRAME);
    seen.push(breaker.pose());
  }
  return seen;
}
const last = (poses: Pose[]) => poses.at(-1) as Pose;

describe("a breaker on level ground", () => {
  test("stands the way it was made", () => {
    // But on its hammers, which hang a little above the ground in the model.
    const at = geometry.getAttribute("position");
    points(new Breaker(0).pose()).forEach(({ x, y, z }, i) => {
      expect(Math.hypot(x - at.getX(i), y - at.getY(i), z - at.getZ(i))).toBeLessThan(0.08);
    });
  });

  test("breathes while it stands, and moves a hammer now and then", () => {
    const seen = live(new Breaker(0), 20);
    const bows = seen.map(({ bow }) => bow);
    expect(Math.max(...bows) - Math.min(...bows)).toBeGreaterThan(0.01);
    const lifts = seen.map(({ hammers }) => Math.max(...hammers.map(({ lift }) => lift)));
    expect(Math.max(...lifts)).toBeGreaterThan(0.1);
    // Most of the time it stands on both.
    expect(lifts.filter((lift) => lift > 0.01).length).toBeLessThan(seen.length / 4);
  });

  test("has feet and hammers on the ground that are down, and nothing below it", () => {
    for (const speed of [0, 1, 3, 6]) {
      const breaker = new Breaker(0);
      live(breaker, 2, speed);
      for (const pose of live(breaker, 1, speed)) {
        const all = points(pose);
        expect(lowest(all), `at ${speed}`).toBeGreaterThan(-0.06);
        pose.feet.forEach(({ lift }, leg) => {
          const foot = all.filter(({ bone }) => bone === LEGS + 3 * leg + FOOT);
          expect(Math.abs(lowest(foot) - lift)).toBeLessThan(0.03);
        });
        pose.hammers.forEach(({ lift }, side) => {
          expect(Math.abs(lowest(hammer(all, side)) - lift), `at ${speed}`).toBeLessThan(0.05);
        });
      }
    }
  });

  test("does not slide: what is down stays where it is in the world", () => {
    for (const speed of [1, 3, 6]) {
      const breaker = new Breaker(0);
      live(breaker, 2, speed);
      const spots = [
        ...HOMES.map(({ right, ahead }, leg) => [LEGS + 3 * leg + FOOT, right, 0, -ahead] as const),
        ...HAMMERS.map(
          ({ right, ahead }, i) => [(ARMS[i] ?? 0) + HAMMER, right, 0.4, -ahead] as const,
        ),
      ];
      const seen = live(breaker, 2, speed).map((pose) => {
        const bones = bonesIn(pose);
        const lifts = [...pose.feet, ...pose.hammers].map(({ lift }) => lift);
        return spots.map(([bone, x, y, z], i) => {
          const [right, , back] = carry(bones, bone, [x, y, z]);
          return { right, ahead: -back, down: lifts[i] === 0 };
        });
      });
      let compared = 0;
      for (let i = 1; i < seen.length; i++) {
        spots.forEach((_, k) => {
          const [a, b] = [seen[i - 1]?.[k], seen[i]?.[k]];
          if (!a?.down || !b?.down) return;
          compared++;
          const slid = Math.hypot(b.right - a.right, b.ahead + speed * FRAME - a.ahead);
          expect(slid, `${k} at ${speed}`).toBeLessThan(0.01);
        });
      }
      expect(compared).toBeGreaterThan(100);
    }
  });

  test("takes large steps with its hammers", () => {
    const breaker = new Breaker(0);
    live(breaker, 2, 6);
    const seen = live(breaker, 4, 6);
    const steps = seen.filter(
      ({ hammers }, i) => hammers[0].lift === 0 && (seen[i - 1]?.hammers[0].lift ?? 0) > 0,
    );
    expect((6 * 4) / steps.length).toBeGreaterThan(3);
    expect(Math.max(...seen.map(({ hammers }) => hammers[0].lift))).toBeGreaterThan(0.5);
  });

  test("shows its weight: it dips as a hammer comes down, and sways from one to the other", () => {
    const breaker = new Breaker(0);
    live(breaker, 2, 6);
    const seen = live(breaker, 2, 6);
    const range = (all: number[]) => Math.max(...all) - Math.min(...all);
    expect(range(seen.map(({ up }) => up))).toBeGreaterThan(0.05);
    expect(range(seen.map(({ sway, roll }) => sway + roll))).toBeGreaterThan(0.1);
    expect(range(seen.map(({ twist, yaw }) => twist + yaw))).toBeGreaterThan(0.15);
  });

  test("keeps the hammers beside the hood, so that both are seen from above", () => {
    for (const speed of [0, 3, 6]) {
      const breaker = new Breaker(0);
      live(breaker, 2, speed);
      for (const pose of live(breaker, 1, speed)) {
        const all = points(pose);
        const xs = all.filter(({ bone }) => bone === HOOD).map(({ x }) => x);
        const inner = [
          Math.max(...hammer(all, 0).map(({ x }) => x)),
          Math.min(...hammer(all, 1).map(({ x }) => x)),
        ];
        expect(inner[0]).toBeLessThan(Math.min(...xs) + 0.35);
        expect(inner[1]).toBeGreaterThan(Math.max(...xs) - 0.35);
      }
    }
  });
});

describe("the blow of a breaker", () => {
  const ready = (id = 0) => {
    const breaker = new Breaker(id);
    live(breaker, 1.5, 0, { prey: 2.5 });
    return breaker;
  };
  const sidesOf = (pose: Pose) => pose.hammers.map(({ lift }) => lift > 0.6);

  test("is raised high while an enemy is close, and not before", () => {
    const breaker = new Breaker(0);
    expect(highest(points(last(live(breaker, 1.5))))).toBeLessThan(4);
    expect(highest(points(last(live(breaker, 1.5, 0, { prey: 2.5 }))))).toBeGreaterThan(4.6);
    expect(breaker.doing).toBe("raise");
    live(breaker, 1.5);
    expect(breaker.doing).toBe("stand");
  });

  test("is not raised again if nobody is left", () => {
    const breaker = ready();
    breaker.fire(0, TANK);
    live(breaker, 1.3, 0, { prey: 1.9 });
    for (const pose of live(breaker, 3)) expect(Math.max(...sidesOf(pose).map(Number))).toBe(0);
    expect(breaker.doing).toBe("stand");
  });

  test("is raised on the last metres of the way there", () => {
    const breaker = new Breaker(0);
    live(breaker, 2, 6);
    let prey = 12;
    while (prey > 2.6) {
      prey -= 6 * FRAME;
      live(breaker, FRAME, 6, { prey });
    }
    expect(highest(points(breaker.pose()))).toBeGreaterThan(4.4);
  });

  test("lands on the deck of a tank, and on somebody small", () => {
    for (const { away, high } of [TANK, { away: 2.2, high: 0.2 }]) {
      for (const id of [0, 1, 2, 3]) {
        const breaker = ready(id);
        breaker.fire(0, { away, high });
        const all = points(last(live(breaker, IMPACT_SECONDS + FRAME)));
        const struck = [0, 1]
          .map((side) => hammer(all, side))
          .filter((h) => furthest(h) > away - 0.3);
        expect(struck.length, `blow ${id} at ${high}`).toBeGreaterThan(0);
        for (const head of struck) expect(Math.abs(lowest(head) - high)).toBeLessThan(0.25);
        expect(lowest(all)).toBeGreaterThan(-0.12);
      }
    }
  });

  test("raises dust below each hammer that lands, and nowhere else", () => {
    for (const [id, falls] of [
      [0, 2],
      [1, 1],
      [3, 1],
    ] as const) {
      const breaker = ready(id);
      breaker.fire(0, TANK);
      const { landing } = breaker;
      expect(landing).toHaveLength(falls);
      const all = points(last(live(breaker, IMPACT_SECONDS + FRAME)));
      for (const { right, ahead, high } of landing) {
        const from = all.map(({ x, y, z }) => Math.hypot(x - right, y - high, -z - ahead));
        expect(Math.min(...from), `blow ${id}`).toBeLessThan(0.35);
      }
    }
  });

  test("lands within a few frames of the harm it does", () => {
    expect(IMPACT_SECONDS).toBeLessThan(0.12);
    const breaker = ready();
    breaker.fire(0, TANK);
    const early = points(last(live(breaker, IMPACT_SECONDS / 3)));
    expect(highest(early)).toBeGreaterThan(4);
  });

  test("still lands soon if nobody saw it coming", () => {
    const breaker = new Breaker(0);
    live(breaker, 1);
    breaker.fire(0, TANK);
    const seen = live(breaker, 0.36);
    expect(Math.max(...seen.map((pose) => highest(points(pose))))).toBeGreaterThan(3.9);
    expect(furthest([0, 1].flatMap((side) => hammer(points(last(seen)), side)))).toBeGreaterThan(
      2.5,
    );
  });

  test("is followed by the next: down for a moment, back, and up again in time", () => {
    const breaker = ready();
    for (const pause of [SOONEST, LATEST, 3.2]) {
      breaker.fire(0, TANK);
      const seen = live(breaker, pause - FRAME, 0, { prey: 1.9 });
      const at = (seconds: number) => points(seen[Math.floor(seconds / FRAME)] as Pose);
      expect(highest(at(0.3))).toBeLessThan(3.9);
      const back = seen[Math.floor(1.3 / FRAME)] as Pose;
      expect(sidesOf(back)).toEqual([false, false]);
      expect(highest(points(last(seen)))).toBeGreaterThan(4.6);
      live(breaker, FRAME);
    }
  });

  test("has room: it is drawn further back if it stands in what it strikes", () => {
    const breaker = new Breaker(0);
    live(breaker, 1, 0, { prey: 2.5 });
    expect(breaker.pose().back).toBe(0);
    const seen = live(breaker, 2, 0, { prey: 1 });
    const { back } = last(seen);
    expect(back).toBeGreaterThan(0.6);
    // The feet step back one by one, and none of them slides.
    seen.slice(1).forEach((pose, i) => {
      const before = seen[i] as Pose;
      pose.feet.forEach(({ ahead, lift }, leg) => {
        const from = before.feet[leg];
        if (lift > 0 || !from || from.lift > 0) return;
        expect(Math.abs(ahead - pose.back - (from.ahead - before.back))).toBeLessThan(0.002);
      });
    });
    // And the blow lands where it would have.
    breaker.fire(0, { away: 1.6, high: 1.6 });
    // The head of a hammer is a little further out than what is led there.
    for (const { ahead } of breaker.landing) expect(ahead).toBeCloseTo(1.8, 5);
    live(breaker, 3, 6);
    expect(breaker.pose().back).toBe(0);
  });

  test("is not always the same, and one hammer is enough to the side", () => {
    const kinds = new Set<string>();
    const breaker = ready();
    for (let i = 0; i < 4; i++) {
      kinds.add(sidesOf(breaker.pose()).join());
      breaker.fire(0, TANK);
      live(breaker, 3, 0, { prey: 1.9 });
    }
    expect(kinds.size).toBe(3);
    for (const [bearing, side] of [
      [0.8, 1],
      [-0.8, 0],
    ] as const) {
      const other = ready();
      other.fire(bearing, TANK);
      const all = points(last(live(other, IMPACT_SECONDS + FRAME)));
      const xs = hammer(all, side).map(({ x }) => x);
      expect(Math.sign(Math.min(...xs) + Math.max(...xs))).toBe(Math.sign(bearing));
      expect(furthest(hammer(all, side))).toBeGreaterThan(1.8);
    }
  });

  test("moves no faster than a blow does, and nothing else is that fast", () => {
    const breaker = new Breaker(0);
    const seen = [
      ...live(breaker, 1),
      ...live(breaker, 1.5, 6),
      ...live(breaker, 0.6, 6, { prey: 4 }),
    ];
    seen.push(...live(breaker, 0.5));
    const struck = seen.length;
    breaker.fire(0.1, TANK);
    seen.push(...live(breaker, 4.5), ...live(breaker, 1, 5));
    seen.slice(1).forEach((pose, i) => {
      const blow = i + 1 >= struck && i + 1 < struck + 0.4 / FRAME;
      expect(moved(seen[i] as Pose, pose), `frame ${i + 1}`).toBeLessThan(blow ? 1.6 : 0.42);
    });
  });
});

describe("a breaker that is seen only now and then", () => {
  test("still has its feet below it, and no legs of rubber", () => {
    for (const pause of [0.1, 0.25, 0.75]) {
      const breaker = new Breaker(0);
      for (let i = 0; i < 20; i++) {
        breaker.advance(6 * pause, CALM, pause);
        breaker.pose().feet.forEach(({ ahead }, leg) => {
          expect(Math.abs(ahead - (HOMES[leg]?.ahead ?? 9)), `after ${pause}`).toBeLessThan(1.6);
        });
      }
    }
    // Even if a foot is far off, it stays on its leg.
    const pose = new Breaker(0).pose();
    const far = pose.feet.map((foot) => ({ ...foot, ahead: foot.ahead - 3 }));
    const all = points({ ...pose, feet: far });
    expect(Math.min(...all.map(({ z }) => -z))).toBeGreaterThan(-2.2);
  });
});

describe("a breaker on uneven ground", () => {
  test("has its feet and its hammers on it", () => {
    const slope: Ground = (right, ahead) => 0.3 * ahead - 0.15 * right;
    const breaker = new Breaker(0);
    live(breaker, 2, 3, { ground: slope });
    for (const pose of live(breaker, 0.7, 3, { ground: slope })) {
      const all = points(pose, slope).map((p) => ({ ...p, y: p.y - slope(p.x, -p.z) }));
      pose.hammers.forEach(({ lift }, side) => {
        expect(Math.abs(lowest(hammer(all, side)) - lift)).toBeLessThan(0.2);
      });
      pose.feet.forEach(({ lift }, leg) => {
        const foot = all.filter(({ bone }) => bone === LEGS + 3 * leg + FOOT);
        expect(Math.abs(lowest(foot) - lift)).toBeLessThan(0.06);
      });
    }
  });
});

describe("a breaker that dies", () => {
  const fall = (id: number, speed = 0, prey?: number) => {
    const breaker = new Breaker(id);
    live(breaker, 1.5, speed, { prey });
    return breaker.die(CALM);
  };

  test("lies on the ground, much lower than it stood", () => {
    for (const id of [0, 1, 2, 3]) {
      const all = points(fall(id)(STILL_AFTER));
      expect(lowest(all), `number ${id}`).toBeGreaterThan(-0.16);
      expect(highest(all), `number ${id}`).toBeLessThan(2.7);
      const hood = all.filter(({ bone }) => bone === HOOD);
      expect(lowest(hood), `number ${id}`).toBeLessThan(0.15);
      for (const side of [0, 1]) expect(lowest(hammer(all, side))).toBeLessThan(0.15);
    }
  });

  test("does not always fall the same way", () => {
    const ways = new Set([0, 1, 2, 3].map((id) => Math.sign(Math.round(fall(id)(9).sway * 2))));
    expect(ways.size).toBe(3);
  });

  test("gets there without a jump, from whatever it did, and then lies still", () => {
    for (const [id, speed, prey] of [
      [0, 0, undefined],
      [1, 6, undefined],
      [2, 0, 2],
    ] as const) {
      const death = fall(id, speed, prey);
      for (let t = FRAME; t < STILL_AFTER; t += FRAME) {
        const most = moved(death(t - FRAME), death(t));
        expect(most, `${id} at ${t.toFixed(2)}`).toBeLessThan(0.5);
      }
      expect(death(STILL_AFTER)).toEqual(death(STILL_AFTER + 5));
    }
  });
});
