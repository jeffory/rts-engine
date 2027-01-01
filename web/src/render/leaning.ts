/** How something in the air leans the way that it is pushed. */

/** How fast the speed that one sees follows the real one, and how fast that is forgotten. */
const [SPEED_RATE, CHANGE_RATE] = [9, 5];
const LEAN_RATE = 12;

interface Way {
  x: number;
  z: number;
}

/** How far it leans, for each metre per second, and for each of those in a second. */
export interface Leans {
  speed: number;
  change: number;
  most: number;
}

export class Leaning {
  /** Metres per second to the east and to the south, and the same a little later. */
  readonly speed: Way = { x: 0, z: 0 };
  readonly #before: Way = { x: 0, z: 0 };
  /** How it leans to the east and to the south. */
  readonly #lean: Way = { x: 0, z: 0 };
  readonly #how: Leans;

  constructor(how: Leans) {
    this.#how = how;
  }

  /** It was moved so far, in metres. */
  follow(went: Readonly<Way>, seconds: number): void {
    const [now, before] = [this.speed, this.#before];
    const [soon, later] = [Math.min(1, SPEED_RATE * seconds), Math.min(1, CHANGE_RATE * seconds)];
    now.x += (went.x / seconds - now.x) * soon;
    now.z += (went.z / seconds - now.z) * soon;
    before.x += (now.x - before.x) * later;
    before.z += (now.z - before.z) * later;
    // The way that it is pushed: ahead as it speeds up, back as it slows down.
    const { speed, change, most } = this.#how;
    const leans = (axis: "x" | "z") =>
      speed * now[axis] + change * CHANGE_RATE * (now[axis] - before[axis]);
    const [toX, toZ] = [leans("x"), leans("z")];
    const much = Math.max(1, Math.hypot(toX, toZ) / most);
    const quick = Math.min(1, LEAN_RATE * seconds);
    this.#lean.x += (toX / much - this.#lean.x) * quick;
    this.#lean.z += (toZ / much - this.#lean.z) * quick;
  }

  /** Forward and to the right, for whoever looks that way. */
  seenFrom(heading: number): { pitch: number; roll: number } {
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const { x, z } = this.#lean;
    return { pitch: x * sin - z * cos, roll: x * cos + z * sin };
  }

  /** How fast it flies, in metres per second. */
  going(heading: number): { right: number; ahead: number } {
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const { x, z } = this.speed;
    return { right: x * cos + z * sin, ahead: x * sin - z * cos };
  }
}
