/**
 * What engineers can make along a line, corner by corner. One more is another
 * entry here, with a place in the row (`buildings.ts`), a sign and a picture.
 */

import type { Point } from "./input/chain.ts";
import type { Action, Query } from "./sim/module.ts";
import { stays } from "./sim/obstacle.ts";
import { decodeTrenches, decodeWallPreview, type Section, type Trench } from "./sim/trenches.ts";

/** In centimetres. */
type Corners = [x: number, z: number][];

/** What tells the plans on the ground apart. */
type Marks = Pick<Trench, "wall" | "wire" | "mines">;

/** What the simulation makes of a line. */
export interface Laid {
  sections: Section[];
  /** How much the player could still plan before this line, if there is a limit. */
  left?: number;
  /** How much a side may have. */
  most?: number;
}

/** What is counted: metres, or one by one. */
interface Unit {
  /** "12 m" */
  says: (count: number) => string;
  /** How much of what a side may have a line takes. */
  takes: (line_m: number, sections: readonly Section[]) => number;
  /** The middle of the last section is no further than this from the end of the line. */
  ends_m: number;
}

export interface LineWork {
  /** Named like a kind of building, for the row and for its sign and picture. */
  name: string;
  /** For its card, if it has a place in the row. */
  card?: { about: string; pace: string };
  words: {
    starts: string;
    /** After how much of it that would be. */
    toDo: string;
    /** On the button that has it done. */
    does: string;
  };
  /** Whether a side may only have so much of it, which is told before the first click. */
  limited: boolean;
  unit: Unit;
  /** How wide it is drawn on the ground. */
  wide_m: number;
  /** Whether a plan is one of these. */
  is: (plan: Marks) => boolean;
  /** Whether it is one line on the ground. If so, new ones are joined to those that are close. */
  connected: boolean;
  ask: (player: number, line_cm: Corners) => Query;
  read: (answer: ArrayBuffer) => Laid;
  order: (units: number[], line_cm: Corners, queue: boolean) => Action;
}

const METRES: Unit = {
  says: (count) => `${count} m`,
  takes: (line_m) => line_m,
  ends_m: 1.5,
};
/** Up to 3.7 m have only one, in the middle and 1 m aside. */
const MINES: Unit = {
  says: (count) => `${count} ${count === 1 ? "mine" : "mines"}`,
  takes: (_, sections) => countIn(sections, "open"),
  ends_m: 2.5,
};

/** It has an order of its own, and no place in the row. */
export const TRENCH: LineWork = {
  name: "trench",
  words: {
    starts: "Click where the trench starts",
    toDo: "to dig",
    does: "Dig",
  },
  limited: false,
  unit: METRES,
  wide_m: 2.2,
  is: ({ wall, wire, mines }) => !wall && !wire && !mines,
  connected: true,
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
  unit: METRES,
  wide_m: 1.1,
  is: ({ wall }) => wall,
  connected: true,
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
  unit: METRES,
  wide_m: 2,
  is: ({ wire }) => wire,
  connected: true,
  ask: (player, line_cm) => ({ wire_preview: { player, line_cm } }),
  read: decodeWallPreview,
  order: (units, line_cm, queue) => ({ lay_wire: { units, line_cm, queue } }),
};

const MINEFIELD: LineWork = {
  name: "mines",
  card: {
    about:
      "Enemies set them off, and your own side does not. Only engineers find them. They are best against creatures, as riflemen stop 50 to 60 m from a trench.",
    pace: "About 40 s for all 12 mines, for a squad of engineers",
  },
  words: {
    starts: "Click where the mines start",
    toDo: "to lay",
    does: "Lay",
  },
  limited: true,
  unit: MINES,
  wide_m: 1.1,
  is: ({ mines }) => mines,
  // Or a second row close beside the first could not be planned.
  connected: false,
  ask: (player, line_cm) => ({ mine_preview: { player, line_cm } }),
  read: decodeWallPreview,
  order: (units, line_cm, queue) => ({ lay_mines: { units, line_cm, queue } }),
};

/** Those with a place in the row. */
export const LAID: readonly LineWork[] = [LOW_WALL, WIRE, MINEFIELD];

export const laidAs = (name: string): LineWork | undefined =>
  LAID.find((work) => work.name === name);

/** What a plan on the ground is about. */
export const workOf = (plan: Marks): LineWork => LAID.find((work) => work.is(plan)) ?? TRENCH;

/** Whoever stands on a section and will not leave blocks it like rock does. */
export function countIn(sections: readonly Section[], state: "blocked" | "open"): number {
  const of = (section: Section) =>
    section.state === "open" && stays(section.obstacle) ? "blocked" : section.state;
  return sections.filter((section) => of(section) === state).length;
}

/** Why the simulation made less of a line than was asked for, if it did. */
export function whyCut(
  { unit }: LineWork,
  line: readonly Point[],
  { left, most = 0, sections }: Laid,
): string | undefined {
  if (left !== undefined && unit.takes(lengthOf(line), sections) >= left)
    return `then your side has all of its ${unit.says(most)}`;
  const [end, last] = [line.at(-1), sections.at(-1)];
  const isCut = end && last && Math.hypot(end[0] - last.x, end[1] - last.z) > unit.ends_m;
  return isCut ? "as long as one can be" : undefined;
}

function lengthOf(line: readonly Point[]): number {
  return line.reduce((sum, [x, z], i) => {
    const [fromX, fromZ] = line[i - 1] ?? [x, z];
    return sum + Math.hypot(x - fromX, z - fromZ);
  }, 0);
}
