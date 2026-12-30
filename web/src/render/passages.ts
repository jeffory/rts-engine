/** Everybody who is on their way into a tunnel or out of one now. */

import type { UnitKind } from "../sim/module.ts";
import type { TerrainField } from "../terrain/field.ts";
import type { Actor, Figures, Situation } from "./figures.ts";
import { Climber, Diver, type Mouth, mouthNear, PIT } from "./passing.ts";

/** Somebody as they were drawn last. */
export interface Traveller {
  actor: Actor<unknown> | undefined;
  figures: Figures<unknown> | undefined;
  owner: number;
  kind: UnitKind | undefined;
  x: number;
  z: number;
  heading: number;
  /** How fast they went, in metres per second. */
  pace: number;
}

/** Somebody who was not there before. */
interface Newcomer extends Omit<Traveller, "actor" | "figures" | "pace"> {
  tall: number;
}

/** Into a mouth, out of one, or up through the ground where there is none. */
export type How = "in" | "out" | "up";

/** They go in from this far away, besides the size of their body. */
const GOES_IN_M = 2.6;
/** Those who come out stand at most so far from the doorstep. */
const COMES_OUT_M = 3.5;
/** Of others one only knows that they are new right there, and look away from it. */
const [NEW_THERE_M, LOOKS_AWAY] = [1.2, 0.5];

export class Passages {
  /** Hears where somebody passes who is so high. */
  onPass: ((x: number, z: number, tall: number, how: How) => void) | undefined;
  readonly #player: number;
  #mouths: readonly Mouth[] = [];
  readonly #below = new Set<number>();
  readonly #climbers = new Map<number, Climber>();
  #divers: { diver: Diver<unknown>; figures: Figures<unknown>; owner: number }[] = [];

  constructor(player: number) {
    this.#player = player;
  }

  /** Call before anything of a frame is asked. */
  begin(mouths: readonly Mouth[]): void {
    this.#mouths = mouths;
  }

  clear(): void {
    this.#below.clear();
    this.#climbers.clear();
    this.#divers = [];
  }

  get divers(): readonly { diver: Diver<unknown>; figures: Figures<unknown>; owner: number }[] {
    return this.#divers;
  }

  /** How many are on their way out, for tests. */
  get climbing(): number {
    return this.#climbers.size;
  }

  isClimbing(entity: number): boolean {
    return this.#climbers.has(entity);
  }

  /** The simulation has them in a tunnel. */
  isBelow(entity: number): void {
    this.#below.add(entity);
    this.#climbers.delete(entity);
  }

  /** Somebody is not there any more. If they were at a mouth, they are seen to go in. */
  goesIn({ actor, figures, owner, kind, x, z, heading, pace }: Traveller): boolean {
    if (!kind?.uses_tunnels || !actor || !figures) return false;
    const mouth = mouthNear(this.#mouths, owner, x, z, kind.radius_cm / 100 + GOES_IN_M);
    if (!mouth) return false;
    const standing = { x, z, heading, above: 0 };
    const diver = new Diver(actor, standing, mouth, figures.tall, pace);
    this.#divers.push({ diver, figures, owner });
    this.#tell(mouth, figures.tall, "in");
    return true;
  }

  /** Somebody is there who was not. Says where they come from, if that is below. */
  comesUp(
    entity: number,
    { x, z, heading, owner, kind, tall }: Newcomer,
  ): "mouth" | "ground" | undefined {
    if (!kind?.uses_tunnels) return undefined;
    const known = this.#below.delete(entity);
    if (!known && owner === this.#player) return undefined;
    const mouth = mouthNear(this.#mouths, owner, x, z, known ? COMES_OUT_M : NEW_THERE_M);
    const same = mouth && Math.cos(heading - mouth.heading) > LOOKS_AWAY;
    if (mouth && (known || same)) {
      this.#climbers.set(entity, new Climber(mouth, tall));
      this.#tell(mouth, tall, "out");
      return "mouth";
    }
    if (!known) return undefined;
    this.onPass?.(x, z, tall, "up");
    return "ground";
  }

  /** Where somebody is drawn who comes out, and how deep. Nothing for all others. */
  place(
    entity: number,
    x: number,
    z: number,
    seconds: number,
  ): { x: number; z: number; deep: number } | undefined {
    const climber = this.#climbers.get(entity);
    if (!climber) return undefined;
    const at = climber.place(x, z, seconds);
    if (!climber.over) return at;
    this.#climbers.delete(entity);
    return undefined;
  }

  /** The ground around somebody at a place, for how they hold themselves there. */
  slope(entity: number, x: number, z: number, now: Situation): Situation["ground"] {
    return this.#climbers.get(entity)?.slope(x, z, now.heading, now.ground) ?? now.ground;
  }

  /** They are not there any more. */
  forget(entity: number): void {
    this.#climbers.delete(entity);
  }

  advance(ground: TerrainField, seconds: number): void {
    for (const { diver } of this.#divers) diver.advance(ground, seconds);
    this.#divers = this.#divers.filter(({ diver }) => !diver.over);
  }

  #tell({ x, z, heading }: Mouth, tall: number, how: How): void {
    const front = PIT.begins;
    this.onPass?.(x + front * Math.sin(heading), z - front * Math.cos(heading), tall, how);
  }
}
