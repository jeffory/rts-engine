/** Where a gun drone that falls comes to lie, and how. */

import * as THREE from "three";
import { type Pose, turnedBy } from "./pose.ts";
import { RING, TOUCHES } from "./rig.ts";

export type Ground = (right: number, ahead: number) => number;
type Held = Pick<Pose, "side" | "ahead" | "pitch" | "roll" | "tumble" | "spin">;

/** How deep it lies in the dirt. */
const SINKS_M = 0.03;
/** The ground is looked at in steps of this size, so far to all sides. */
const [STEP_M, SLIDES_M] = [0.125, 0.875];
const REACH = Math.ceil((SLIDES_M + RING) / STEP_M);
const ROW = 2 * REACH + 1;
/** To slide so much further, it has to get that much lower. */
const COST = 0.5;
/** How far it leans at most, and what it tries: all ways roughly, and then better around the best. */
const [LEANS, TRIES] = [1.2, 3];
const FINER = [0.15, 0.075, 0.04];
/** By leaning only a little more or less it does not get lower than by this. */
const FINER_M = 0.12;
/** Higher over the ground than this it has got stuck, and is turned and moved until it fits. */
const STUCK_M = 0.72;
const TURNS = [0, 1, -1].map((turn) => (turn * Math.PI) / 3);
const MOVES = [
  [0, 0],
  [0.125, 0],
  [-0.125, 0],
  [0, 0.125],
  [0, -0.125],
] as const;

/** All steps to the right and ahead that lead no further than this, and how far they do. */
function within(metres: number): readonly (readonly [right: number, ahead: number, far: number])[] {
  const most = Math.ceil(metres / STEP_M);
  const steps = Array.from({ length: 2 * most + 1 }, (_, i) => i - most);
  return steps
    .flatMap((i) => steps.map((k) => [i, k, STEP_M * Math.hypot(i, k)] as const))
    .filter(([, , far]) => far <= metres);
}
/** Where it can slide to, and the places in the table that the ring covers there. */
const SLIDES = within(SLIDES_M);
const COVERED = Int32Array.from(within(RING), ([right, ahead]) => ahead * ROW + right);

/** What is furthest out comes first. That is in the way most often, and then the others do not matter. */
const POINTS = [...TOUCHES].sort((a, b) => Math.hypot(...b) - Math.hypot(...a));

const matrix = new THREE.Matrix4();
const point = new THREE.Vector3();

/** The ground around a place, looked at once. What is higher than `most` is a wall, and it slides off that. */
export class Landing {
  readonly #heights = new Float32Array(ROW * ROW);
  readonly #right: number;
  readonly #ahead: number;
  readonly #most: number;

  constructor(ground: Ground, right: number, ahead: number, most: number) {
    [this.#right, this.#ahead, this.#most] = [right, ahead, most];
    for (let i = 0; i < ROW * ROW; i++) {
      const [column, row] = [(i % ROW) - REACH, Math.floor(i / ROW) - REACH];
      this.#heights[i] = ground(right + STEP_M * column, ahead + STEP_M * row);
    }
  }

  #at(right: number, ahead: number): number {
    const column = Math.round((right - this.#right) / STEP_M) + REACH;
    const row = Math.round((ahead - this.#ahead) / STEP_M) + REACH;
    if (column < 0 || row < 0 || column >= ROW || row >= ROW) return Number.NEGATIVE_INFINITY;
    return this.#heights[row * ROW + column] ?? 0;
  }

  /** How high its middle has to be so that nothing of it is in the ground. No matter how much if it is `enough`. */
  clears(held: Held, enough = Number.POSITIVE_INFINITY): number {
    turnedBy(matrix, held);
    let most = Number.NEGATIVE_INFINITY;
    for (const [x, y, z] of POINTS) {
      point.set(x, y, z).applyMatrix4(matrix);
      const high = this.#at(held.side + point.x, held.ahead - point.z);
      if (high <= this.#most) most = Math.max(most, high - point.y);
      if (most > enough + SINKS_M) return most;
    }
    return most - SINKS_M;
  }

  /** The nearest place where nothing is in its way, or where that is as low as it gets. */
  #place(): { side: number; ahead: number } {
    let [least, best] = [Number.POSITIVE_INFINITY, { side: this.#right, ahead: this.#ahead }];
    for (const [i, k, far] of SLIDES) {
      const middle = (REACH + k) * ROW + REACH + i;
      let high = Number.NEGATIVE_INFINITY;
      for (const beside of COVERED) high = Math.max(high, this.#heights[middle + beside] ?? 0);
      const cost = high + COST * far;
      if (cost >= least - 1e-6) continue;
      least = cost;
      best = { side: this.#right + STEP_M * i, ahead: this.#ahead + STEP_M * k };
    }
    return best;
  }

  /** Lays it where and how its middle gets as low as it can. */
  settle(from: Pose): Pose {
    const start = { ...from, ...this.#place() };
    const lies = this.#lean(start);
    const floor = this.#at(lies.side, lies.ahead);
    let best = lies;
    for (const [right, ahead] of MOVES) {
      for (const turn of TURNS) {
        if (best.up - floor < STUCK_M) return best;
        const held = { side: start.side + right, ahead: start.ahead + ahead };
        const now = this.#lean({ ...start, ...held, spin: start.spin + turn }, best.up);
        if (now.up < best.up - 1e-6) best = now;
      }
    }
    return best;
  }

  /** Leans it so that its middle gets as low as it can where it is, or gives up if that is not below `least`. */
  #lean(start: Pose, least = Number.POSITIVE_INFINITY): Pose {
    let best = { ...start, up: this.clears(start) };
    const look = (pitch: number, roll: number) => {
      const held = { ...start, pitch, roll };
      const up = this.clears(held, Math.min(best.up, least + FINER_M));
      if (up < best.up - 1e-6) best = { ...held, up };
    };
    for (let i = -TRIES; i <= TRIES; i++) {
      for (let k = -TRIES; k <= TRIES; k++) {
        const [pitch, roll] = [(LEANS * i) / TRIES, (LEANS * k) / TRIES];
        if (Math.hypot(pitch, roll) <= LEANS) look(start.pitch + pitch, start.roll + roll);
      }
    }
    if (best.up > least + FINER_M) return best;
    for (const finer of FINER) {
      const { pitch, roll } = best;
      for (const [a, b] of WAYS) look(pitch + finer * a, roll + finer * b);
    }
    return best;
  }
}
const WAYS = [-1, 0, 1].flatMap((a) => [-1, 0, 1].map((b) => [a, b] as const));
