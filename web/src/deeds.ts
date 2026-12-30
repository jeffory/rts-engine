/**
 * What a click on the battlefield does. The sign beside the mouse and the
 * orders both come from here, so that they cannot disagree.
 */

import type { Ground } from "./input/facing.ts";
import type { Structure } from "./sim/structures.ts";
import type { Trench } from "./sim/trenches.ts";
import { type Caller, visit } from "./structures.ts";

/** A vehicle of theirs, and how much of its health is left. */
export interface Damaged {
  unit: number;
  percent: number;
}

/** What there is at the place that a click is about. */
export interface Under {
  /** Nothing beside the map. */
  at: Ground | undefined;
  enemy: number | undefined;
  structure: Structure | undefined;
  /** An enemy was seen inside of it, and nobody can see now who is there. */
  isRemembered?: boolean;
  /** Buildings of the enemy can be torn down here. */
  razes?: boolean;
  /** One where there is something to dig or to mend. */
  trench: Trench | undefined;
  /** A mouth of theirs through which they can go, or the only one that they have. */
  tunnel?: "open" | "alone" | undefined;
  vehicle?: Damaged | undefined;
  /** One of their own whom they could guard, while that is asked for. */
  friend?: number | undefined;
}

/** Somebody who is sent there. */
export interface Sent extends Caller {
  digs: boolean;
  repairs: boolean;
  /** Has something that goes through the walls of what is there. */
  razes: boolean;
  /** Has nothing to fight with. */
  unarmed?: boolean;
  /** Goes through tunnels, and has no mouth that is nearer than the one that is there. */
  passes?: boolean;
  here?: boolean;
}

/** What some of them do there. */
export type Deed = { units: number[] } & (
  | { does: "attack" | "guard"; target: number }
  | { does: "build" | "repair" | "enter" | "raze"; structure: Structure }
  /** To that mouth, or `into` it and out somewhere else. */
  | { does: "pass"; structure: Structure; into: boolean }
  | { does: "dig" | "mend"; trench: Trench }
  | { does: "fix"; vehicle: Damaged }
  | {
      does: "move" | "attack-move" | "patrol" | "fire-at";
      at: Ground;
      /** The click is on a building of the enemy that none of them can do anything to. */
      inVain?: boolean;
      /** The click is on a tunnel mouth, and there is no other one. */
      leadsNowhere?: boolean;
    }
);

export type Does = Deed["does"];

/**
 * Everything that a click does, and who does what. The first of these is what
 * the click is about, and the others are for those who cannot do that. With
 * `attacks` they stop to fight on their way.
 */
export function deedsOf(
  { at, enemy, structure, isRemembered, razes, trench, tunnel, vehicle }: Under,
  sent: readonly Sent[],
  attacks: boolean,
  player: number,
): Deed[] {
  const deeds: Deed[] = [];
  const all = sent.map(({ unit }) => unit);
  if (enemy !== undefined) {
    deeds.push({ does: "attack", units: all, target: enemy });
  } else if (vehicle && at && sent.some(({ repairs }) => repairs)) {
    const units = sent.filter(({ repairs }) => repairs).map(({ unit }) => unit);
    const others = all.filter((unit) => !units.includes(unit) && unit !== vehicle.unit);
    deeds.push({ does: "fix", units, vehicle });
    deeds.push({ does: attacks ? "attack-move" : "move", units: others, at });
  } else if (razes && structure && isTheirs(structure, player)) {
    // The others go along with those who can, or fight whoever is there.
    const able = sent.filter(({ razes }) => razes).map(({ unit }) => unit);
    const others = all.filter((unit) => !able.includes(unit));
    const { x, z } = structure;
    if (able.length > 0) deeds.push({ does: "raze", units: [...able, ...others], structure });
    else deeds.push({ does: "attack-move", units: all, at: { x, z }, inVain: true });
  } else if (structure) {
    const { attack, build, enter, move } = visit(structure, sent, player);
    const { finished, garrison, x, z } = structure;
    if (isRemembered) deeds.push({ does: "attack-move", units: attack, at: { x, z } });
    else if (garrison !== undefined)
      deeds.push({ does: "attack", units: attack, target: garrison });
    deeds.push({ does: finished ? "repair" : "build", units: build, structure });
    deeds.push({ does: "enter", units: enter, structure });
    const through = sent.filter(({ unit, passes }) => passes && move.includes(unit));
    const others = move.filter((unit) => through.every((one) => one.unit !== unit));
    const passing = through.map(({ unit }) => unit);
    if (tunnel === "open") {
      // The simulation decides it in the same way.
      const into = through.filter(({ here }) => here).length * 2 > through.length;
      deeds.push({ does: "pass", units: passing, structure, into });
      deeds.push({ does: "move", units: others, at: { x, z } });
    } else {
      const leadsNowhere = tunnel === "alone" && passing.length > 0;
      deeds.push({
        does: "move",
        units: move,
        at: { x, z },
        ...(leadsNowhere && { leadsNowhere }),
      });
    }
  } else if (at) {
    const others = sent.filter(({ digs }) => !trench || !digs).map(({ unit }) => unit);
    if (trench) {
      const units = all.filter((unit) => !others.includes(unit));
      deeds.push({ does: trench.finished ? "mend" : "dig", units, trench });
    }
    deeds.push({ does: attacks ? "attack-move" : "move", units: others, at });
  }
  const unarmed = new Set(sent.filter(({ unarmed }) => unarmed).map(({ unit }) => unit));
  const spares = (deed: Deed) =>
    deed.does === "attack" || deed.does === "raze" || (structure && deed.does === "attack-move");
  return deeds
    .map((deed) =>
      spares(deed) ? { ...deed, units: deed.units.filter((unit) => !unarmed.has(unit)) } : deed,
    )
    .filter(({ units }) => units.length > 0);
}

/** Nobody is inside. Otherwise it is about those. */
const isTheirs = ({ owner, holder }: Structure, player: number): boolean =>
  owner !== player && holder === undefined;

/** What is fired at there, whoever it is. Of a structure they are to hit the middle. */
export const placeIn = ({ at, structure }: Under): Ground | undefined =>
  structure ? { x: structure.x, z: structure.z } : at;

/** Everything that a click does while a place to fire at is being chosen. */
export function firesAt(under: Under, units: number[]): Deed[] {
  const at = placeIn(under);
  return at && units.length > 0 ? [{ does: "fire-at", units, at }] : [];
}

/** Everything that a click does while the next point of a patrol is being chosen. */
export function patrolsTo({ at }: Under, units: number[]): Deed[] {
  return at && units.length > 0 ? [{ does: "patrol", units, at }] : [];
}

/** The same while somebody to guard is. Nobody guards himself. */
export function guardsAt({ friend }: Under, units: readonly number[]): Deed[] {
  const guards = units.filter((unit) => unit !== friend);
  if (friend === undefined || guards.length === 0) return [];
  return [{ does: "guard", units: guards, target: friend }];
}
