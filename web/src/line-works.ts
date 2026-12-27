/**
 * What engineers can make along a line, corner by corner. One more is another
 * entry here, with a place in the row (`buildings.ts`), a sign and a picture.
 */

import type { Action, Query } from "./sim/module.ts";
import { decodeTrenches, decodeWallPreview, type Section, type Trench } from "./sim/trenches.ts";

/** In centimetres. */
type Corners = [x: number, z: number][];

/** What tells the plans on the ground apart. */
type Marks = Pick<Trench, "wall" | "wire">;

/** What the simulation makes of a line. */
export interface Laid {
  sections: Section[];
  /** How many metres the player could still plan before this line, if there is a limit. */
  left?: number;
  /** How many metres a side may have. */
  most?: number;
}

export interface LineWork {
  /** Named like a kind of building, for the row and for its sign and picture. */
  name: string;
  /** For its card, if it has a place in the row. */
  card?: { about: string; pace: string };
  words: {
    starts: string;
    /** After the metres that would be made. */
    toDo: string;
    /** On the button that has it done. */
    does: string;
  };
  /** Whether a side may only have so much of it, which is told before the first click. */
  limited: boolean;
  /** How wide it is drawn on the ground. */
  wide_m: number;
  /** Whether a plan is one of these. New ones are joined to them. */
  is: (plan: Marks) => boolean;
  ask: (player: number, line_cm: Corners) => Query;
  read: (answer: ArrayBuffer) => Laid;
  order: (units: number[], line_cm: Corners, queue: boolean) => Action;
}

/** It has an order of its own, and no place in the row. */
export const TRENCH: LineWork = {
  name: "trench",
  words: {
    starts: "Click where the trench starts",
    toDo: "to dig",
    does: "Dig",
  },
  limited: false,
  wide_m: 2.2,
  is: ({ wall, wire }) => !wall && !wire,
  ask: (player, line_cm) => ({ trench_preview: { player, line_cm } }),
  read: (answer) => ({ sections: decodeTrenches(answer)[0]?.sections ?? [] }),
  order: (units, line_cm, queue) => ({ dig: { units, line_cm, queue } }),
};

/** Measured with lines of 10 to 40 m, where both take 9 to 11 s and a trench 20 to 25 s. */
const PACE = "About 10 s for 10 m, for a squad of engineers";

const LOW_WALL: LineWork = {
  name: "low_wall",
  card: {
    about: "Cover from either side. Tanks flatten it, and light vehicles have to go round.",
    pace: PACE,
  },
  words: {
    starts: "Click where the sandbags start",
    toDo: "to lay",
    does: "Lay",
  },
  limited: true,
  wide_m: 1.1,
  is: ({ wall }) => wall,
  ask: (player, line_cm) => ({ wall_preview: { player, line_cm } }),
  read: decodeWallPreview,
  order: (units, line_cm, queue) => ({ lay_wall: { units, line_cm, queue } }),
};

const WIRE: LineWork = {
  name: "wire",
  card: {
    about:
      "Slows people and creatures down, yours too. Tanks flatten it, and light vehicles have to go round. It gives no cover.",
    pace: PACE,
  },
  words: {
    starts: "Click where the wire starts",
    toDo: "to lay",
    does: "Lay",
  },
  limited: true,
  wide_m: 2,
  is: ({ wire }) => wire,
  ask: (player, line_cm) => ({ wire_preview: { player, line_cm } }),
  read: decodeWallPreview,
  order: (units, line_cm, queue) => ({ lay_wire: { units, line_cm, queue } }),
};

/** Those with a place in the row. */
export const LAID: readonly LineWork[] = [LOW_WALL, WIRE];

export const laidAs = (name: string): LineWork | undefined =>
  LAID.find((work) => work.name === name);

/** What a plan on the ground is about. */
export const workOf = (plan: Marks): LineWork => LAID.find((work) => work.is(plan)) ?? TRENCH;
