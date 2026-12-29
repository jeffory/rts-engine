import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import { FLIES_M } from "../aloft.ts";
import type { Situation } from "../figures.ts";
import { NUMBERS_PER_BONE, type Spot } from "../joints.ts";
import { bent, carry, loadShapes, thinned } from "../testing.ts";
import { joined } from "../vehicle/machines.ts";
import { bend, GunDrone, type Pose, STILL_AFTER } from "./gun-drone.ts";
import { BLADES, BLUR, BONES, boneOf, GUNS, HULL, JOINTS, MUZZLES, RING } from "./rig.ts";

const FRAME = 1 / 60;
const TURN = 2 * Math.PI;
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
type Ground = (right: number, ahead: number) => number;

let geometry: THREE.BufferGeometry;
beforeAll(async () => {
  geometry = thinned(joined(boneOf, await loadShapes("gun_drone")), (_, i) => i % 3 === 0);
});

function bonesIn(pose: Pose): Float32Array {
  const bones = new Float32Array(BONES * NUMBERS_PER_BONE);
  bend(bones, 0, pose);
  return bones;
}
/** Of what is solid, and big enough to be seen. */
const points = (pose: Pose) => bent(geometry, bonesIn(pose)).filter(({ bone }) => bone !== BLADES);
const middle = (pose: Pose): Spot => carry(bonesIn(pose), HULL, [0, 0, 0]);
/** How upright its ring is, and how much higher its front and its right side are than the middle. */
function leaning(pose: Pose): { up: number; front: number; right: number } {
  const bones = bonesIn(pose);
  const [, y] = middle(pose);
  const high = (at: Spot) => carry(bones, HULL, at)[1] - y;
  return { up: high([0, 1, 0]), front: high([0, 0, -1]), right: high([1, 0, 0]) };
}
/** The way that a gun points: to the right, up, and ahead. */
function pointing(pose: Pose, gun: number): Spot {
  const bones = bonesIn(pose);
  const [x, y, z] = MUZZLES[gun] as Spot;
  const [a, b] = [carry(bones, GUNS + gun, [x, y, z]), carry(bones, GUNS + gun, [x, y, z + 1])];
  return [a[0] - b[0], a[1] - b[1], b[2] - a[2]];
}
/** How far a bone is from being shrunk to nothing. */
const size = (pose: Pose, bone: number): number => {
  const bones = bonesIn(pose);
  const [a, b] = [carry(bones, bone, [0, 0, 0]), carry(bones, bone, [1, 0, 0])];
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
};

interface Flight {
  /** Metres per second to the east and to the south, by the seconds. */
  speed?: (t: number) => readonly [x: number, z: number];
  heading?: number;
  around?: Partial<Situation>;
}
function live(one: GunDrone, seconds: number, { speed, heading = 0, around }: Flight = {}): Pose[] {
  const seen: Pose[] = [];
  for (let t = 0; t < seconds - 1e-9; t += FRAME) {
    const [x, z] = speed?.(t) ?? [0, 0];
    const went = { x: x * FRAME, z: z * FRAME };
    one.advance(Math.hypot(went.x, went.z), { ...CALM, heading, went, ...around }, FRAME);
    seen.push(one.pose());
  }
  return seen;
}
const last = (poses: Pose[]) => poses.at(-1) as Pose;
const north = (speed: number) => (): readonly [number, number] => [0, -speed];

describe("a gun drone in the air", () => {
  test("hangs three metres up, nearly level, and is never quite still", () => {
    for (const id of [0, 1, 2, 3, 4, 5]) {
      const seen = live(new GunDrone(id), 6);
      const heights = seen.map((pose) => middle(pose)[1]);
      for (const high of heights) expect(Math.abs(high - FLIES_M)).toBeLessThan(0.4);
      const [low, high] = [Math.min(...heights), Math.max(...heights)];
      expect(high - low).toBeGreaterThan(0.06);
      expect(high - low).toBeLessThan(0.25);
      for (const pose of seen) expect(leaning(pose).up).toBeGreaterThan(0.995);
    }
  });

  test("never does the same as another of its flight, and rings that meet are not equally high", () => {
    const flight = [7, 8, 9].map((id) => live(new GunDrone(id), 5));
    for (const [a, b] of [
      [0, 1],
      [1, 2],
      [0, 2],
    ] as const) {
      const apart = (flight[a] ?? []).map((pose, i) =>
        Math.abs(middle(pose)[1] - middle((flight[b] ?? [])[i] as Pose)[1]),
      );
      // A ring is this high.
      expect(Math.min(...apart)).toBeGreaterThan(0.1);
      const off = (flight[a] ?? []).map((pose, i) => pose.turned - (flight[b]?.[i]?.turned ?? 0));
      expect(Math.abs(Math.sin(off[0] ?? 0))).toBeGreaterThan(0.05);
    }
  });

  test("leans the way it flies, against it when it brakes, and into turns", () => {
    const one = new GunDrone(0);
    live(one, 2);
    const starts = live(one, 0.5, { speed: (t) => [0, -Math.min(9, 10 * t)] });
    expect(Math.min(...starts.map((pose) => leaning(pose).front))).toBeLessThan(-0.35);
    const flies = leaning(last(live(one, 3, { speed: north(9) })));
    expect(flies.front).toBeLessThan(-0.12);
    expect(flies.front).toBeGreaterThan(-0.35);
    expect(Math.abs(flies.right)).toBeLessThan(0.08);
    const brakes = live(one, 1, { speed: (t) => [0, -Math.max(0, 9 - 10 * t)] });
    expect(Math.max(...brakes.map((pose) => leaning(pose).front))).toBeGreaterThan(0.12);

    // To the right on a circle.
    const two = new GunDrone(0);
    live(two, 2, { speed: north(9) });
    let way = 0;
    let lowest = 0;
    for (let i = 0; i < 60; i++) {
      way += 1.5 * FRAME;
      const speed = () => [9 * Math.sin(way), -9 * Math.cos(way)] as const;
      const [pose] = live(two, FRAME, { heading: way, speed });
      lowest = Math.min(lowest, leaning(pose as Pose).right);
    }
    expect(lowest).toBeLessThan(-0.2);
  });

  test("does not jerk from one frame to the next, not even if it is put somewhere else", () => {
    const one = new GunDrone(4);
    const seen = live(one, 2, {
      speed: (t) => (Math.abs(t - 1) < FRAME / 2 ? [900, 0] : [0, -Math.min(9, 10 * t)]),
    });
    seen.slice(1).forEach((pose, i) => {
      const [now, before] = [leaning(pose), leaning(seen[i] as Pose)];
      expect(Math.abs(now.front - before.front)).toBeLessThan(0.05);
      expect(Math.abs(now.right - before.right)).toBeLessThan(0.05);
    });
  });

  test("has a blur instead of blades, that turns so slowly that one can follow it", () => {
    const seen = live(new GunDrone(2), 2);
    for (const pose of seen) {
      expect(size(pose, BLADES)).toBeLessThan(0.01);
      expect(size(pose, BLUR)).toBeCloseTo(1);
    }
    seen.slice(1).forEach((pose, i) => {
      const on = (pose.turned - (seen[i]?.turned ?? 0) + TURN) % TURN;
      // Two blades look the same after half a turn. A quarter of that is easy to follow.
      expect(on).toBeGreaterThan(0.05);
      expect(on).toBeLessThan(Math.PI / 4);
    });
  });
});

describe("the guns", () => {
  /** Shoots at somebody on the ground as far away, and says where it points then. */
  function shoots(one: GunDrone, bearing: number, away: number, flight: Flight = {}): Pose {
    for (let i = 0; i < 40; i++) {
      one.fire(bearing, undefined, away);
      live(one, 3 * FRAME, flight);
    }
    return one.pose();
  }

  test("point down at people on the ground, and further down the closer they are", () => {
    for (const away of [4, 10, 40]) {
      const one = new GunDrone(0);
      const pose = shoots(one, 0, away);
      for (const gun of [0, 1]) {
        const [x, up, ahead] = pointing(pose, gun);
        expect(Math.abs(x)).toBeLessThan(0.06);
        const falls = (-up / ahead) * away;
        // From the gun to the chest of somebody.
        expect(Math.abs(falls - 2.2), `${away} m`).toBeLessThan(0.1 * away);
        expect(falls).toBeGreaterThan(0);
      }
    }
  });

  test("point up at somebody on a hill, and down into a trench", () => {
    const at = (high: number) => {
      const one = new GunDrone(0);
      return pointing(shoots(one, 0, 12, { around: { ground: () => high } }), 0)[1];
    };
    expect(at(5)).toBeGreaterThan(0.1);
    expect(at(-2)).toBeLessThan(at(0) - 0.1);
  });

  test("find those who are not where it flies to, whichever way that is", () => {
    for (const bearing of [0.6, 1.7, -2.4, 3.1]) {
      const one = new GunDrone(3);
      live(one, 1, { speed: north(9) });
      const pose = shoots(one, bearing, 15, { speed: north(9) });
      const [x, , ahead] = pointing(pose, 1);
      const points = Math.atan2(x, ahead) + one.turned;
      expect(Math.cos(points - bearing), `${bearing}`).toBeGreaterThan(0.99);
    }
  });

  test("still point at the same place when it leans as it flies", () => {
    const one = new GunDrone(0);
    live(one, 2, { speed: north(9) });
    const pose = shoots(one, 0, 12, { speed: north(9) });
    expect(leaning(pose).front).toBeLessThan(-0.12);
    const [, up, ahead] = pointing(pose, 0);
    expect(Math.abs((-up / ahead) * 12 - 2.2)).toBeLessThan(0.4);
  });

  test("look at an enemy before the first shot, and otherwise nearly level", () => {
    const [idle, ready] = [undefined, 6].map((prey) => {
      const one = new GunDrone(0);
      return pointing(last(live(one, 1.5, { around: { prey } })), 0)[1];
    });
    expect(idle).toBeGreaterThan(-0.25);
    expect(ready).toBeLessThan(-0.28);
  });

  test("fire by turns, and only the one that fires is thrown back", () => {
    const one = new GunDrone(0);
    live(one, 1);
    const back = (pose: Pose, gun: number) => {
      const bones = bonesIn({ ...pose, down: 0, aside: 0, pitch: 0, roll: 0 });
      return carry(bones, GUNS + gun, MUZZLES[gun] as Spot)[2] - (MUZZLES[gun]?.[2] ?? 0);
    };
    const used: number[] = [];
    for (let shot = 0; shot < 4; shot++) {
      one.fire(0, undefined, 20);
      used.push(one.barrel);
      const seen = live(one, 0.05);
      const [mine, other] = [one.barrel, 1 - one.barrel];
      const most = (gun: number) => Math.max(...seen.map((pose) => back(pose, gun) + pose.ahead));
      expect(most(mine)).toBeGreaterThan(0.03);
      if (shot === 0) expect(most(other)).toBeLessThan(0.01);
    }
    expect(used[0]).toBe(used[2]);
    expect(used[1]).toBe(used[3]);
    expect(used[0]).not.toBe(used[1]);
  });

  test("turn on the ring and stay on it", () => {
    const pose = { ...new GunDrone(0).pose(), down: 0.6, aside: 0.5 };
    const bones = bonesIn(pose);
    JOINTS.forEach((joint, gun) => {
      const [a, b] = [carry(bones, HULL, joint), carry(bones, GUNS + gun, joint)];
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(1e-5);
    });
  });
});

describe("a gun drone that is shot down", () => {
  const CRATER: Ground = (right, ahead) => -1.2 * Math.max(0, 1 - Math.hypot(right, ahead) / 2.4);
  /** Two metres wide like all of them, and it is not hit right over the middle. */
  const TRENCH: Ground = (right) => (Math.abs(right - 0.4) < 1 ? -2.3 : 0);
  const LEDGES: Ground = (right) => TRENCH(right, 0) + (Math.abs(right - 0.4) > 0.48 ? 1 : 0);
  const SLOPE: Ground = (right, ahead) => 0.35 * ahead - 0.2 * right;
  /** Close to a building that is higher than it flies. */
  const HOUSE: Ground = (right) => (right > 0.5 ? 6 : 0);
  const PLACES: Record<string, Ground> = {
    level: () => 0,
    crater: CRATER,
    trench: TRENCH,
    ledges: (right, ahead) => (TRENCH(right, ahead) < 0 ? LEDGES(right, ahead) : 0),
    slope: SLOPE,
    house: HOUSE,
  };
  const over: Partial<Record<string, number>> = { crater: 1, trench: 2.3, ledges: 2.3 };

  function falls(id: number, place: string, speed = 0): (age: number) => Pose {
    const one = new GunDrone(id);
    const ground: Ground = (right, ahead) =>
      (PLACES[place] as Ground)(right, ahead) - (PLACES[place] as Ground)(0, 0);
    const around = { ground, over: over[place] ?? 0 };
    live(one, 2, { speed: north(speed), around });
    return one.die({ ...CALM, ...around });
  }
  /** How far the lowest point is over the ground that is below it. */
  function gap(pose: Pose, place: string): number {
    const at = PLACES[place] as Ground;
    // A corner of it may be in the wall beside it, but it is not lifted over that.
    const wall = place === "house" ? 5 : 2;
    // Right beside an edge it does not matter on which side of it a point is.
    const low = (x: number, z: number) =>
      Math.min(...[-0.1, 0, 0.1].flatMap((dx) => [-0.1, 0, 0.1].map((dz) => at(x + dx, dz - z))));
    const here = at(0, 0);
    let least = Number.POSITIVE_INFINITY;
    for (const { x, y, z } of points(pose)) {
      // Around a point the ground is no higher than right below it, so most cannot be the lowest.
      if (y - (at(x, -z) - here) >= least) continue;
      const high = low(x, z) - here;
      if (high < wall) least = Math.min(least, y - high);
    }
    return least;
  }

  test("begins where it was, and moves without a jump until it lies still", () => {
    for (const id of [0, 1, 2, 3, 4, 5]) {
      const one = new GunDrone(id);
      const before = last(live(one, 1.3, { speed: north(6) }));
      const falls = one.die(CALM);
      expect(middle(falls(0))[1]).toBeCloseTo(middle(before)[1], 5);
      let [seen, most] = [middle(falls(0)), 0];
      for (let age = FRAME; age < STILL_AFTER; age += FRAME) {
        const now = middle(falls(age));
        most = Math.max(most, Math.hypot(now[0] - seen[0], now[1] - seen[1], now[2] - seen[2]));
        seen = now;
      }
      // It is this fast at the end of a fall from three metres.
      expect(most).toBeLessThan(10 * FRAME);
      expect(falls(STILL_AFTER)).toEqual(falls(60));
    }
  });

  test("begins as high over a trench as it flew there", () => {
    const [, over] = middle(falls(0, "trench")(0));
    const [, beside] = middle(falls(0, "level")(0));
    expect(over - beside).toBeCloseTo(2.3, 5);
  });

  test.each(["level", "slope", "ledges"])("never has its edge in the ground: %s", (place) => {
    for (const id of [0, 1, 2, 3, 4, 5]) {
      const falling = falls(id, place, 6);
      for (let age = 0; age < STILL_AFTER; age += FRAME) {
        expect(gap(falling(age), place), `${id} at ${age}`).toBeGreaterThan(-0.12);
      }
    }
  });

  test("is on the ground within a second or so, and not in it, whatever the ground is like", () => {
    for (const place of Object.keys(PLACES)) {
      for (const id of [0, 1, 2, 3, 4, 5]) {
        const falling = falls(id, place, id % 2 === 0 ? 0 : 5);
        expect(gap(falling(0.15), place), `${place} ${id} begins`).toBeGreaterThan(1);
        for (const age of [0.3, 0.6, 0.8, 1, 1.2, 1.5]) {
          expect(gap(falling(age), place), `${place} ${id} at ${age}`).toBeGreaterThan(-0.16);
        }
        const lies = gap(falling(30), place);
        expect(lies, `${place} ${id}`).toBeGreaterThan(-0.12);
        expect(lies, `${place} ${id}`).toBeLessThan(0.06);
      }
    }
  });

  test("lies down in a trench and not across it, and never stands on edge elsewhere", () => {
    for (const id of [0, 1, 2, 3, 4, 5]) {
      const [x, high] = middle(falls(id, "trench")(30));
      // From the floor, and away from the wall that it was close to.
      expect(high, `${id}`).toBeLessThan(0.6);
      expect(Math.abs(x - 0.4)).toBeLessThan(1.05 - RING);
      // Between the ledges it has to lean.
      const between = falls(id, "ledges")(30);
      expect(middle(between)[1], `${id}`).toBeLessThan(1);
      const reach = points(between).map((at) => Math.abs(at.x - 0.4));
      expect(Math.max(...reach)).toBeLessThan(1.1);
      for (const place of ["level", "crater", "house"]) {
        expect(Math.abs(leaning(falls(id, place)(30)).up), `${place} ${id}`).toBeGreaterThan(0.75);
      }
    }
  });

  test("does not come down on the roof beside it, but in front of the wall", () => {
    for (const id of [0, 1, 2, 3, 4, 5]) {
      const [x, high] = middle(falls(id, "house")(30));
      expect(high).toBeLessThan(0.5);
      expect(x + RING).toBeLessThan(0.65);
    }
  });

  test("tumbles on the way, and does not always lie the same way up", () => {
    const ends = [0, 1, 2, 3, 4, 5].map((id) => leaning(falls(id, "level")(30)).up);
    expect(ends.some((up) => up > 0.7)).toBe(true);
    expect(ends.some((up) => up < -0.7)).toBe(true);
    for (const id of [0, 1, 2, 3, 4, 5]) {
      const falling = falls(id, "level");
      const least = Math.min(
        ...Array.from({ length: 50 }, (_, i) => leaning(falling(i / 50)).up).map((up) => up),
      );
      expect(least, `${id}`).toBeLessThan(0.9);
    }
  });

  test("goes on the way it flew, and shows its blades, which stop", () => {
    const [, , z] = middle(falls(0, "level", 9)(30));
    expect(z).toBeLessThan(-1.2);
    expect(z).toBeGreaterThan(-2.2);
    const falling = falls(1, "level");
    expect(size(falling(0.05), BLUR)).toBeCloseTo(1);
    for (const age of [0.5, 5]) {
      expect(size(falling(age), BLADES)).toBeCloseTo(1);
      expect(size(falling(age), BLUR)).toBeLessThan(0.01);
    }
    expect(falling(1.2).turned).toBe(falling(5).turned);
    expect(falling(0.5).turned).not.toBe(falling(0.6).turned);
  });

  test("raises dust once, where and when it hits the ground", () => {
    const one = new GunDrone(0);
    live(one, 1);
    const falling = one.die(CALM);
    const hits = Array.from({ length: 200 }, (_, i) => i * FRAME).filter((age) => {
      const [low, next] = [gap(falling(age), "level"), gap(falling(age + FRAME), "level")];
      return low > 0.05 && next <= 0.05;
    });
    expect(hits.length).toBeGreaterThan(0);
    expect(Math.abs((hits[0] ?? 0) - (one.crash?.after ?? 9))).toBeLessThan(0.15);
  });
});
