import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import type { Situation } from "../figures.ts";
import { NUMBERS_PER_BONE } from "../joints.ts";
import { bent, loadGeometry } from "../testing.ts";
import { bend, Drone, type Pose } from "./drone.ts";
import { AXLE_M, BODY, BONES, FOOT, giveParts, HIP, HOMES, LEGS, LID } from "./rig.ts";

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
type Ground = (right: number, ahead: number) => number;

let geometry: THREE.BufferGeometry;
beforeAll(async () => {
  geometry = await loadGeometry("ammo_drone");
  giveParts(geometry);
});

/** An `expect` for each of them takes seconds, so look at all at once. */
function points(pose: Pose, ground: Ground = () => 0) {
  const bones = new Float32Array(BONES * NUMBERS_PER_BONE);
  bend(bones, 0, pose, ground);
  return bent(geometry, bones);
}
const lowest = (all: { y: number }[]) => Math.min(...all.map(({ y }) => y));
const highest = (all: { y: number }[]) => Math.max(...all.map(({ y }) => y));
const legOf = (bone: number) => (bone >= LEGS ? Math.floor((bone - LEGS) / 3) : undefined);

/** Walks straight ahead, and is seen in every frame. */
function live(drone: Drone, seconds: number, speed = 0, around: Partial<Situation> = {}): Pose[] {
  const seen: Pose[] = [];
  for (let t = 0; t < seconds - 1e-9; t += FRAME) {
    drone.advance(speed * FRAME, { ...CALM, ...around }, FRAME);
    seen.push(drone.pose());
  }
  return seen;
}

describe("a drone on level ground", () => {
  test("stands the way it was made", () => {
    const at = geometry.getAttribute("position");
    points(new Drone(0).pose()).forEach(({ x, y, z }, i) => {
      expect(Math.hypot(x - at.getX(i), y - at.getY(i), z - at.getZ(i))).toBeLessThan(0.02);
    });
  });

  test("has every foot that is down flat on the ground, and nothing below it", () => {
    for (const speed of [0, 0.8, 2, 3.8]) {
      const drone = new Drone(0);
      live(drone, 1, speed);
      for (const pose of live(drone, 0.6, speed)) {
        const all = points(pose);
        expect(lowest(all)).toBeGreaterThan(-0.005);
        pose.feet.forEach(({ lift }, leg) => {
          const foot = all.filter(({ bone }) => bone === LEGS + 3 * leg + FOOT);
          expect(lowest(foot)).toBeCloseTo(lift, 2);
        });
      }
    }
  });

  test("keeps its body level and at one height, as it is heavy", () => {
    for (const speed of [0.8, 2, 3.8]) {
      const drone = new Drone(0);
      live(drone, 1.5, speed);
      const seen = live(drone, 1, speed);
      const ups = seen.map(({ up }) => up);
      expect(Math.max(...ups) - Math.min(...ups)).toBeLessThan(0.03);
      // But not like a box on rails.
      expect(Math.max(...ups) - Math.min(...ups)).toBeGreaterThan(0.004);
      for (const { pitch, roll } of seen) {
        expect(Math.abs(pitch) + Math.abs(roll)).toBeLessThan(0.05);
      }
    }
  });

  test("keeps its legs clear of the chest and of each other", () => {
    for (const speed of [0.8, 2, 3.8]) {
      const drone = new Drone(0);
      live(drone, 1, speed);
      for (const pose of live(drone, 0.6, speed)) {
        const all = points(pose);
        const chest = lowest(all.filter(({ bone, x }) => bone === BODY && Math.abs(x) > 0.41));
        const legs = all.filter(({ bone, y, z }) => {
          if (bone < LEGS || (bone - LEGS) % 3 === HIP) return false;
          // What has slid into the drum of the hip, 22 cm across, takes up no room.
          const axle = HOMES[legOf(bone) ?? 0]?.ahead ?? 0;
          return Math.hypot(y - AXLE_M, z + axle) >= 0.11;
        });
        // Below the overhang, beside the hull, and not in the pipes on its sides.
        expect(highest(legs)).toBeLessThan(chest);
        expect(Math.min(...legs.map(({ x }) => Math.abs(x)))).toBeGreaterThan(0.25);
        const high = legs.filter(({ y }) => y > 0.32);
        expect(Math.min(...high.map(({ z }) => Math.abs(z)))).toBeGreaterThan(0.265);
        for (const [front, hind] of [
          [0, 2],
          [1, 3],
        ] as const) {
          const zs = (leg: number) => all.filter((p) => legOf(p.bone) === leg).map(({ z }) => z);
          expect(Math.min(...zs(hind))).toBeGreaterThan(Math.max(...zs(front)));
        }
      }
    }
  });

  test("has no gaps in its legs", () => {
    const drone = new Drone(0);
    for (const speed of [0.8, 3.8]) {
      for (const pose of live(drone, 1.5, speed)) {
        const all = points(pose);
        HOMES.forEach((_, leg) => {
          const part = (n: number) => all.filter(({ bone }) => bone === LEGS + 3 * leg + n);
          expect(lowest(part(0))).toBeLessThan(highest(part(1)));
          expect(lowest(part(1))).toBeLessThan(highest(part(2)));
        });
      }
    }
  });
});

describe("a drone on a slope", () => {
  const slope: Ground = (right, ahead) => 0.45 * ahead - 0.2 * right;
  const around = { ground: slope };

  test("tilts with it, and has its feet flat on it", () => {
    const drone = new Drone(0);
    live(drone, 1.5, 2, around);
    for (const pose of live(drone, 0.5, 2, around)) {
      expect(pose.climb).toBeCloseTo(0.45, 1);
      expect(pose.bank).toBeCloseTo(-0.2, 1);
      const all = points(pose, slope).map((p) => ({ ...p, y: p.y - slope(p.x, -p.z) }));
      expect(lowest(all)).toBeGreaterThan(-0.03);
      pose.feet.forEach(({ lift }, leg) => {
        const foot = all.filter(({ bone }) => bone === LEGS + 3 * leg + FOOT);
        expect(Math.abs(lowest(foot) - lift)).toBeLessThan(0.03);
      });
    }
  });

  test("gets used to it little by little", () => {
    const drone = new Drone(0);
    live(drone, 1, 2);
    const seen = live(drone, 0.5, 2, around);
    for (let i = 1; i < seen.length; i++) {
      expect(Math.abs((seen[i]?.climb ?? 0) - (seen[i - 1]?.climb ?? 0))).toBeLessThan(0.08);
    }
  });
});

describe("a drone in a trench", () => {
  const ledge = { climbed: 0, up: 0, wall: 0, below: false };

  test("turns lengthwise, as it does not fit across", () => {
    for (const heading of [0, 0.6, 1.5, 2.5, -2, -0.3]) {
      const drone = new Drone(0);
      live(drone, 3, 0, { heading, ledge });
      const way = heading + drone.turned;
      expect(Math.abs(Math.cos(way - ledge.wall))).toBeLessThan(0.05);
      // The shorter way round.
      expect(Math.abs(drone.turned)).toBeLessThan(Math.PI / 2 + 0.1);
      expect(drone.pose().feet.every(({ lift }) => lift === 0)).toBe(true);
    }
  });

  test("goes backwards rather than turn round in it", () => {
    const drone = new Drone(0);
    const along = Math.PI / 2;
    live(drone, 1, 2, { heading: along, ledge });
    expect(drone.turned).toBeCloseTo(0, 2);
    live(drone, 2, 2, { heading: -along, ledge });
    expect(Math.abs(drone.turned)).toBeCloseTo(Math.PI, 2);
    expect(drone.doing).toBe("walk");
  });

  test("turns back once it is out of it", () => {
    const drone = new Drone(0);
    live(drone, 2, 0, { heading: 0.3, ledge });
    expect(Math.abs(drone.turned)).toBeGreaterThan(1);
    live(drone, 3, 0, { heading: 0.3 });
    expect(drone.turned).toBe(0);
  });

  test("stands on level boards, whatever the ground beside them does", () => {
    const drone = new Drone(0);
    live(drone, 1, 0, { ledge, ground: (right) => 0.4 * right });
    expect(Math.abs(drone.pose().bank)).toBeLessThan(0.01);
  });
});

describe("what goes on with it", () => {
  test("is to walk or to stand", () => {
    const drone = new Drone(0);
    live(drone, 1, 2);
    expect(drone.doing).toBe("walk");
    live(drone, 1);
    expect(drone.doing).toBe("stand");
  });

  test("goes by where it really went, also to the side", () => {
    const drone = new Drone(0);
    const [x, z] = [1.2 * FRAME, 0];
    for (let i = 0; i < 60; i++) drone.advance(0, { ...CALM, went: { x, z } }, FRAME);
    expect(drone.doing).toBe("walk");
  });
});

describe("a drone that is out of the game", () => {
  const fallen = (off: boolean, age: number, id = 0) => {
    const drone = new Drone(id);
    live(drone, 1, 2);
    return drone.die(CALM, off)(age);
  };

  test("lies down on its belly when it is shut down, with the lid closed", () => {
    for (const id of [0, 1, 2, 3]) {
      const all = points(fallen(true, 5, id));
      const belly = lowest(all.filter(({ bone }) => bone === BODY));
      expect(belly).toBeGreaterThan(0);
      expect(belly).toBeLessThan(0.09);
      expect(lowest(all)).toBeGreaterThan(-0.03);
      // Lower than one that stands by as much as can be seen from above.
      expect(highest(all)).toBeLessThan(highest(points(new Drone(id).pose())) - 0.17);
      expect(fallen(true, 5, id).lid).toBe(0);
    }
  });

  test("sticks its feet out to the front and to the back then", () => {
    const { feet } = fallen(true, 5);
    feet.forEach(({ ahead, lift }, leg) => {
      expect(Math.abs(ahead)).toBeGreaterThan(Math.abs(HOMES[leg]?.ahead ?? 0) + 0.15);
      expect(lift).toBe(0);
    });
  });

  test("lies askew when it is destroyed, with the lid blown open", () => {
    for (const id of [0, 1, 2, 3]) {
      const pose = fallen(false, 5, id);
      expect(Math.abs(pose.roll) + Math.abs(pose.pitch)).toBeGreaterThan(0.12);
      const all = points(pose);
      expect(lowest(all)).toBeGreaterThan(-0.1);
      const lid = all.filter(({ bone }) => bone === LID);
      expect(highest(lid)).toBeGreaterThan(highest(all.filter(({ bone }) => bone === BODY)) + 0.15);
    }
  });

  test("gets there without a jump, and then lies still", () => {
    for (const off of [true, false]) {
      const drone = new Drone(0);
      const last = live(drone, 1, 2).at(-1);
      const fall = drone.die(CALM, off);
      let was = points(last ?? drone.pose());
      for (let age = 0; age < 2; age += FRAME) {
        const now = points(fall(age));
        const moved = now.map((p, i) => {
          const q = was[i] ?? p;
          return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
        });
        expect(Math.max(...moved)).toBeLessThan(off ? 0.06 : 0.25);
        was = now;
      }
      expect(fall(1.5)).toEqual(fall(9));
    }
  });
});
