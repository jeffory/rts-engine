/**
 * Whoever goes into a tunnel or comes out of one. For the simulation they are
 * below as soon as they are at the mouth, and up again right in front of it. Here
 * they go into its pit first and sink into the dark, and come out of there.
 */

import type { StructureKind } from "../sim/module.ts";
import type { Structure } from "../sim/structures.ts";
import type { TerrainField } from "../terrain/field.ts";
import type { Actor, Situation, Standing } from "./figures.ts";
import { situation } from "./situation.ts";

type Around = Situation["ground"];

export interface Mouth {
  id: number;
  owner: number;
  x: number;
  z: number;
  heading: number;
  /** Where people are who have just come out, for the simulation. */
  door: { x: number; z: number };
}

/** From the middle of a mouth to its front, in metres: where one begins to sink, and is gone. */
export const PIT = { begins: 2.3, ends: -0.6 } as const;
/** Between its ribs one has to go through here, and not further to the side than that. */
const [GATE_M, ASIDE_M] = [2.6, 1.3];
/** One that has so much of its health is as good as finished. */
const NEARLY = 97;
/** They go in as fast as they came, within these limits, in metres per second. */
const [LEAST_PACE, MOST_PACE] = [3.6, 8];
/** How fast somebody turns, in radians per second. */
const TURN_RATE = 5;
/** They catch up at this speed, and slower towards the end. */
const [CATCHES, SLOWS] = [2.6, 2.6];
/** No slope down there is steeper. */
const STEEP = 0.8;

const TURN = 2 * Math.PI;

export function mouthsAmong(
  structures: readonly Omit<Mouth & Pick<Structure, "kind" | "finished" | "health">, "door">[],
  kinds: readonly StructureKind[],
): Mouth[] {
  return structures.flatMap(({ id, owner, x, z, heading, kind, finished, health }) => {
    const { tunnel, door } = kinds[kind] ?? {};
    if (!tunnel || !door || (!finished && health < NEARLY)) return [];
    const at = inFront({ x, z, heading }, door[0] / 100, door[1] / 100);
    return [{ id, owner, x, z, heading, door: at }];
  });
}

/** The mouth of a side at whose doorstep somebody is, or who is at most so far from it. */
export function mouthNear(
  mouths: readonly Mouth[],
  owner: number,
  x: number,
  z: number,
  reach: number,
): Mouth | undefined {
  const away = ({ door }: Mouth) => Math.hypot(door.x - x, door.z - z);
  const [near] = mouths
    .filter((mouth) => mouth.owner === owner && away(mouth) <= reach)
    .sort((a, b) => away(a) - away(b));
  return near;
}

type Spot = Pick<Mouth, "x" | "z" | "heading">;

function inFront({ x, z, heading }: Spot, right: number, front: number) {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  return { x: x + right * cos + front * sin, z: z + right * sin - front * cos };
}

/** Where a place is, seen from the middle of a mouth. */
export function aheadOf(mouth: Spot, x: number, z: number): { right: number; front: number } {
  const [sin, cos] = [Math.sin(mouth.heading), Math.cos(mouth.heading)];
  const [dx, dz] = [x - mouth.x, z - mouth.z];
  return { right: dx * cos + dz * sin, front: dx * sin - dz * cos };
}

/** How deep somebody so high is in the pit. */
function deepAt(front: number, tall: number): number {
  const part = Math.min(1, Math.max(0, (PIT.begins - front) / (PIT.begins - PIT.ends)));
  return (tall + 0.15) * part ** 1.25;
}

/** The ground around somebody in there, for how they hold themselves. */
function slopeAt(
  mouth: Mouth,
  x: number,
  z: number,
  heading: number,
  tall: number,
  bare: Around,
): Around {
  const here = deepAt(aheadOf(mouth, x, z).front, tall);
  if (here === 0) return bare;
  const flat = Math.min(1, (STEEP * (PIT.begins - PIT.ends)) / (tall + 0.15));
  return (right, ahead) => {
    const to = inFront({ x, z, heading }, right, ahead);
    return bare(right, ahead) - flat * (deepAt(aheadOf(mouth, to.x, to.z).front, tall) - here);
  };
}

/** Somebody who goes in. The simulation has them somewhere else by now. */
export class Diver<P> {
  readonly #actor: Actor<P>;
  readonly #mouth: Mouth;
  readonly #tall: number;
  readonly #pace: number;
  #standing: Standing;

  constructor(actor: Actor<P>, from: Standing, mouth: Mouth, tall: number, pace: number) {
    [this.#actor, this.#mouth, this.#tall] = [actor, mouth, tall];
    this.#pace = Math.min(MOST_PACE, Math.max(LEAST_PACE, pace));
    const { x, z, heading } = from;
    this.#standing = { x, z, heading, above: this.#above(x, z) };
  }

  get standing(): Standing {
    return this.#standing;
  }

  get over(): boolean {
    return aheadOf(this.#mouth, this.#standing.x, this.#standing.z).front <= PIT.ends;
  }

  pose(): P {
    return this.#actor.pose();
  }

  advance(ground: TerrainField, seconds: number): void {
    if (seconds <= 0) return;
    const { x, z, heading } = this.#standing;
    const { right, front } = aheadOf(this.#mouth, x, z);
    // Straight to the gate, and then along its middle.
    const outside = front > GATE_M;
    const to = outside
      ? inFront(this.#mouth, Math.max(-0.4, Math.min(0.4, right)), GATE_M - 0.3)
      : inFront(this.#mouth, 0.5 * right, front - 1);
    const [dx, dz] = [to.x - x, to.z - z];
    const by = (this.#pace * seconds) / Math.max(0.01, Math.hypot(dx, dz));
    const went = { x: dx * by, z: dz * by };
    const off = Math.atan2(dx, -dz) - heading;
    const most = TURN_RATE * seconds;
    const turned = Math.max(-most, Math.min(most, off - TURN * Math.round(off / TURN)));
    const now = { x: x + went.x, z: z + went.z, heading: heading + turned };
    this.#standing = { ...now, above: this.#above(now.x, now.z) };
    const around: Situation = situation(ground, now.x, now.z, now.heading, now.heading);
    const slope = slopeAt(this.#mouth, now.x, now.z, now.heading, this.#tall, around.ground);
    this.#actor.advance(this.#pace * seconds, { ...around, ground: slope, went }, seconds);
  }

  #above(x: number, z: number): number {
    return 0 - deepAt(aheadOf(this.#mouth, x, z).front, this.#tall);
  }
}

/** Somebody who comes out. They begin in the pit, and catch up with where the simulation has them. */
export class Climber {
  readonly #mouth: Mouth;
  readonly #tall: number;
  /** How far behind they are. Known once they have been seen. */
  #behind: number | undefined;

  constructor(mouth: Mouth, tall: number) {
    [this.#mouth, this.#tall] = [mouth, tall];
  }

  get over(): boolean {
    return this.#behind === 0;
  }

  /** Where they are drawn who are at a place for the simulation. */
  place(x: number, z: number, seconds: number): { x: number; z: number; deep: number } {
    const at = aheadOf(this.#mouth, x, z);
    this.#behind ??= Math.max(0, at.front - PIT.ends);
    const rate = Math.min(CATCHES, SLOWS * this.#behind + 0.2);
    this.#behind = Math.max(0, this.#behind - rate * seconds);
    if (this.#behind === 0) return { x, z, deep: 0 };
    const front = at.front - this.#behind;
    // Not through the ribs, however far to the side it goes afterwards.
    const wide = ASIDE_M * Math.max(0.3, front / GATE_M) + 1.5 * Math.max(0, front - GATE_M);
    const right = Math.max(-wide, Math.min(wide, at.right));
    return { ...inFront(this.#mouth, right, front), deep: deepAt(front, this.#tall) };
  }

  /** The ground around them there. */
  slope(x: number, z: number, heading: number, bare: Around): Around {
    return slopeAt(this.#mouth, x, z, heading, this.#tall, bare);
  }
}
