/**
 * Where the feet of the walker find a hold. One that would come down in a trench
 * or on top of sandbags comes down beside that, and stays there.
 */

import type { Foot } from "../gait.ts";
import type { Slope } from "../place.ts";
import type { Ground } from "./pose.ts";

/** How the body lies, and how high over the ground at its middle. */
type Lies = Slope & { over: number };

/** What is this much lower or higher than the ground around it is nothing to stand on, in metres. */
const [DEEP_M, TALL_M] = [0.7, 0.4];
/** How far it looks for something better, and in how many directions. */
const [FAR_M, STEP_M, WAYS] = [2, 0.25, 16];
/** How fast a foot in the air changes its mind, per second. */
const RATE = 11;

interface Off {
  east: number;
  south: number;
}

export class Footing {
  /** How far each foot is from where its gait has it. It is the same while the foot is down. */
  readonly #offs: Off[];

  constructor(feet: number) {
    this.#offs = Array.from({ length: feet }, () => ({ east: 0, south: 0 }));
  }

  /** `ground` is what is around the body, and `heading` which way that faces. */
  advance(
    feet: readonly Readonly<Foot & { planted: boolean }>[],
    ground: Ground,
    lies: Lies,
    heading: number,
    seconds: number,
  ): void {
    const rate = 1 - Math.exp(-RATE * seconds);
    feet.forEach(({ right, ahead, planted }, leg) => {
      const off = this.#offs[leg];
      if (!off || planted) return;
      const to = beside(ground, lies, right, ahead, heading);
      off.east += (to.east - off.east) * rate;
      off.south += (to.south - off.south) * rate;
    });
  }

  /** The feet where they are drawn. */
  place(feet: readonly Readonly<Foot>[], heading: number): Foot[] {
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    return feet.map(({ right, ahead, lift, turn }, leg) => {
      const { east, south } = this.#offs[leg] ?? { east: 0, south: 0 };
      return {
        right: right + east * cos + south * sin,
        ahead: ahead + east * sin - south * cos,
        lift,
        turn,
      };
    });
  }
}

/** How far it is from a place to the nearest one to stand on, on the map. */
function beside(
  ground: Ground,
  { climb, bank, over }: Lies,
  right: number,
  ahead: number,
  heading: number,
): Off {
  const good = (r: number, a: number) => {
    const off = ground(r, a) - over - climb * a - bank * r;
    return off > -DEEP_M && off < TALL_M;
  };
  if (good(right, ahead)) return { east: 0, south: 0 };
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  for (let far = STEP_M; far <= FAR_M; far += STEP_M) {
    for (let i = 0; i < WAYS; i++) {
      const way = (i / WAYS) * 2 * Math.PI;
      const [east, south] = [far * Math.cos(way), far * Math.sin(way)];
      // Not right on the edge.
      const [e, s] = [east * (1 + STEP_M / far), south * (1 + STEP_M / far)];
      if (good(right + e * cos + s * sin, ahead + e * sin - s * cos)) return { east: e, south: s };
    }
  }
  return { east: 0, south: 0 };
}
