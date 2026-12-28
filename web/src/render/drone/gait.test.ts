import { describe, expect, test } from "vitest";
import type { Gait } from "../gait.ts";
import { droneGait } from "./gait.ts";
import { HOMES } from "./rig.ts";

const FRAME = 1 / 60;
/** How fast soldiers get going, by the data, and about how fast they turn. */
const [GAINS, TURNS] = [16, 20];
interface Way {
  /** Metres per second to the right and ahead, and radians per second to the right. */
  right?: number;
  ahead?: number;
  turns?: number;
}

/** Walks over level ground, and knows where in the world it is. */
class Walker {
  readonly gait = droneGait(3);
  x = 0;
  z = 0;
  heading = 0.4;
  readonly #speed = { right: 0, ahead: 0, turned: 0 };
  /** Where each foot was in the world, whether it stood there, and when. */
  readonly seen: { x: number; z: number; planted: boolean; turn: number }[][] = [];

  go(seconds: number, { right = 0, ahead = 0, turns = 0 }: Way): this {
    for (let t = 0; t < seconds - 1e-9; t += FRAME) {
      const speed = this.#speed;
      speed.right = towards(speed.right, right, GAINS);
      speed.ahead = towards(speed.ahead, ahead, GAINS);
      speed.turned = towards(speed.turned, turns, TURNS);
      const went = {
        right: speed.right * FRAME,
        ahead: speed.ahead * FRAME,
        turned: speed.turned * FRAME,
      };
      const [sin, cos] = [Math.sin(this.heading), Math.cos(this.heading)];
      this.x += went.right * cos + went.ahead * sin;
      this.z += went.right * sin - went.ahead * cos;
      this.heading += went.turned;
      this.gait.advance(went, FRAME);
      this.seen.push(this.gait.feet.map((foot) => this.#inWorld(foot)));
    }
    return this;
  }

  #inWorld({ right, ahead, turn, planted }: Gait["feet"][number]) {
    const [sin, cos] = [Math.sin(this.heading), Math.cos(this.heading)];
    const x = this.x + right * cos + ahead * sin;
    return { x, z: this.z + right * sin - ahead * cos, planted, turn: turn + this.heading };
  }

  /** How often a foot came down since some frame. */
  steps(from = 0): number {
    const down = (frame: number, leg: number) => this.seen[frame]?.[leg]?.planted;
    let count = 0;
    for (let i = from + 1; i < this.seen.length; i++) {
      for (let leg = 0; leg < 4; leg++) if (down(i, leg) && !down(i - 1, leg)) count++;
    }
    return count;
  }
}

const towards = (from: number, to: number, rate: number) =>
  from + Math.min(rate * FRAME, Math.max(-rate * FRAME, to - from));

const WAYS: Record<string, Way> = {
  slowly: { ahead: 0.8 },
  "at a walk": { ahead: 1.5 },
  "as fast as the gunners": { ahead: 3.8 },
  "faster still": { ahead: 4.6 },
  backwards: { ahead: -1.2 },
  sideways: { right: 0.7, ahead: 0.5 },
  "in a curve": { ahead: 1.6, turns: 0.9 },
  "on the spot": { turns: 1.5 },
};

describe.each(Object.entries(WAYS))("a drone that goes %s", (_, way) => {
  test("keeps a foot that is down exactly where it is", () => {
    const { seen } = new Walker().go(6, way);
    for (let i = 1; i < seen.length; i++) {
      for (let leg = 0; leg < 4; leg++) {
        const [a, b] = [seen[i - 1]?.[leg], seen[i]?.[leg]];
        if (!a?.planted || !b?.planted) continue;
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(1e-9);
        expect(Math.abs(a.turn - b.turn)).toBeLessThan(1e-9);
      }
    }
  });

  test("moves its feet without a jump, and lifts those that move", () => {
    const walker = new Walker();
    const speed = Math.hypot(way.right ?? 0, way.ahead ?? 0) + (way.turns ?? 0);
    for (let i = 0; i < 240; i++) {
      walker.go(FRAME, way);
      for (const { lift, planted } of walker.gait.feet) {
        if (planted) expect(lift).toBe(0);
        else expect(lift).toBeGreaterThanOrEqual(0);
        expect(lift).toBeLessThan(0.14);
      }
    }
    const { seen } = walker;
    for (let i = 1; i < seen.length; i++) {
      for (let leg = 0; leg < 4; leg++) {
        const [a, b] = [seen[i - 1]?.[leg], seen[i]?.[leg]];
        if (!a || !b) continue;
        // A foot in the air has to overtake the body.
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(FRAME * (speed * 2.5 + 10));
      }
    }
  });

  test("never reaches further than its legs, nor steps on its own feet", () => {
    const walker = new Walker();
    for (let i = 0; i < 360; i++) {
      walker.go(FRAME, way);
      const { feet } = walker.gait;
      feet.forEach(({ right, ahead }, leg) => {
        const home = HOMES[leg] ?? { right: 0, ahead: 0 };
        expect(Math.hypot(right - home.right, ahead - home.ahead)).toBeLessThan(0.36);
      });
      // A foot is 27 cm long and 21 cm wide.
      for (const [front, hind] of [
        [feet[0], feet[2]],
        [feet[1], feet[3]],
      ]) {
        if (front && hind) expect(front.ahead - hind.ahead).toBeGreaterThan(0.29);
      }
      for (const [left, right] of [
        [feet[0], feet[1]],
        [feet[2], feet[3]],
      ]) {
        if (left && right) expect(right.right - left.right).toBeGreaterThan(0.3);
      }
    }
  });
});

describe("the feet of the drone", () => {
  test("stay on the ground, but for one at a walk and two when it hurries", () => {
    const most = (way: Way) =>
      Math.max(
        ...new Walker()
          .go(8, way)
          .seen.slice(90)
          .map((feet) => feet.filter(({ planted }) => !planted).length),
      );
    expect(most({ ahead: 0.5 })).toBe(1);
    expect(most({ ahead: 0.8 })).toBe(1);
    expect(most({ ahead: 3.8 })).toBe(2);
  });

  test("take longer steps when it hurries, but no more than it takes", () => {
    const perMetre = (ahead: number) => new Walker().go(8, { ahead }).steps() / 4 / (8 * ahead);
    expect(perMetre(1)).toBeGreaterThan(perMetre(3.8) * 1.3);
    expect(perMetre(3.8)).toBeGreaterThan(1);
    expect(perMetre(1)).toBeLessThan(2.2);
  });

  test("stay where they are while it stands, and while others push it a little", () => {
    const walker = new Walker().go(1, {});
    expect(walker.steps()).toBe(0);
    for (let i = 0; i < 40; i++) walker.go(0.05, { ahead: 0.4 }).go(0.05, { ahead: -0.4 });
    expect(walker.steps()).toBe(0);
  });

  test("end up below it again once it stops, one after the other", () => {
    for (const way of Object.values(WAYS)) {
      const walker = new Walker().go(3.13, way);
      const stopped = walker.seen.length;
      walker.go(1.6, {});
      walker.gait.feet.forEach(({ right, ahead, turn, planted }, leg) => {
        const home = HOMES[leg] ?? { right: 0, ahead: 0 };
        expect(planted).toBe(true);
        expect(Math.hypot(right - home.right, ahead - home.ahead)).toBeLessThan(0.06);
        expect(Math.abs(turn)).toBeLessThan(0.2);
      });
      const after = walker.steps(stopped + 60);
      expect(after).toBeLessThanOrEqual(4);
    }
  });

  test("come along if it is put somewhere else", () => {
    const { gait } = new Walker().go(1, { ahead: 2 });
    gait.advance({ right: 30, ahead: 0, turned: 0 }, FRAME);
    gait.feet.forEach(({ right, ahead }, leg) => {
      expect([right, ahead]).toEqual([HOMES[leg]?.right, HOMES[leg]?.ahead]);
    });
  });
});
