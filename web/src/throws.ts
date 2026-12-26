/**
 * What is seen before smoke comes down: somebody throws it or a gun fires it. The
 * simulation only says where it lands and when, and who does it.
 */

import { RELEASE_SECONDS } from "./render/soldier/throw-moves.ts";
import { type Frame, TICKS_PER_SECOND } from "./sim/interpolator.ts";
import type { UnitKind } from "./sim/module.ts";
import type { Cloud } from "./sim/smoke.ts";
import { type BattleEvent, isCompanion, kindIn, weaponIn } from "./sim/snapshot.ts";

/** Behind the newest tick by more than this, time jumps. The same as for units. */
const MOST_LAG_TICKS = 3;
/** What should have been seen longer ago than this is left out. */
const LATE_SECONDS = 0.5;

export interface Stage {
  /** Somebody begins to throw this way. It leaves their hand `RELEASE_SECONDS` later. */
  swing(entity: number, bearing: number): void;
  /** It leaves somebody's hand and lands after so many seconds. */
  hurl(entity: number, from: Place, to: Place, seconds: number): void;
  /** It lands and gives off smoke that spreads this wide. */
  pop(at: Place, wide: number): void;
}

interface Place {
  x: number;
  z: number;
}

interface Throw {
  cloud: Cloud;
  by: number;
  /** The tick when it lands. */
  lands: number;
  /** Who throws it, once they have begun. A gun has fired by then. */
  hand?: { entity: number; left: boolean } | "gun";
}

export class Throws {
  readonly #stage: Stage;
  readonly #throws = new Map<string, Throw>();
  #tick = 0;
  /** The tick on the screen, with a fraction. */
  #shown = 0;

  constructor(stage: Stage) {
    this.#stage = stage;
  }

  clear(): void {
    this.#throws.clear();
    this.#tick = this.#shown = 0;
  }

  /** Takes what the simulation says about some tick. */
  told(clouds: readonly Cloud[], tick: number): void {
    this.#tick = tick;
    const coming = new Set<string>();
    for (const cloud of clouds) {
      const { x, z, by, lands } = cloud;
      if (by === undefined || lands === 0) continue;
      const key = `${by} ${x} ${z}`;
      coming.add(key);
      if (!this.#throws.has(key)) this.#throws.set(key, { cloud, by, lands: tick + lands });
    }
    // Whoever has fallen or walks away with the gun does not throw the rest.
    for (const [key, { hand }] of this.#throws) {
      if (!hand && !coming.has(key)) this.#throws.delete(key);
    }
  }

  /** Lets `seconds` of the battle go by. Returns the shells that are fired. */
  advance(frame: Frame, kinds: readonly UnitKind[], seconds: number): BattleEvent[] {
    const next = this.#shown + seconds * TICKS_PER_SECOND;
    this.#shown = Math.min(this.#tick, Math.max(this.#tick - MOST_LAG_TICKS, next));
    const fired: BattleEvent[] = [];
    if (seconds <= 0) return fired;
    for (const [key, one] of this.#throws) {
      const left = (one.lands - this.#shown) / TICKS_PER_SECOND;
      if (!one.hand) this.#begin(one, left, frame, kinds, fired);
      const { hand, cloud } = one;
      if (hand && hand !== "gun" && !hand.left && left <= airSeconds(kinds, frame, one.by)) {
        hand.left = true;
        const from = placeOf(frame, hand.entity);
        if (from && left > 0) this.#stage.hurl(hand.entity, from, cloud, left);
      }
      if (left > 0) continue;
      this.#throws.delete(key);
      if (left > -LATE_SECONDS) this.#stage.pop(cloud, cloud.wide);
    }
    return fired;
  }

  #begin(
    one: Throw,
    left: number,
    frame: Frame,
    kinds: readonly UnitKind[],
    fired: BattleEvent[],
  ): void {
    const { by, cloud } = one;
    const kind = kindOf(kinds, frame, by);
    if (!kind?.smoke || left > kind.smoke.flight_ms / 1000) return;
    if (kind.smoke.fired) {
      one.hand = "gun";
      const weapon = kind.weapons[0]?.[0] ?? 0;
      const i = membersOf(frame, by).find((i) => weaponIn(frame.state[i] ?? 0) === weapon);
      if (i === undefined || left <= 0) return;
      const [entity, x, z] = [frame.ids[i] ?? -1, frame.x[i] ?? 0, frame.z[i] ?? 0];
      const to = { toX: cloud.x, toZ: cloud.z, seconds: left };
      fired.push({ type: "launch", tick: this.#tick, weapon, entity, x, z, ...to });
      return;
    }
    const busy = new Set(
      [...this.#throws.values()].map(({ hand }) => hand !== "gun" && hand?.entity),
    );
    const far = (i: number) =>
      Math.hypot((frame.x[i] ?? 0) - cloud.x, (frame.z[i] ?? 0) - cloud.z) +
      (busy.has(frame.ids[i] ?? -1) ? 1000 : 0);
    const [nearest] = membersOf(frame, by).sort((a, b) => far(a) - far(b));
    if (nearest === undefined) return;
    const entity = frame.ids[nearest] ?? -1;
    one.hand = { entity, left: false };
    const [x, z] = [frame.x[nearest] ?? 0, frame.z[nearest] ?? 0];
    this.#stage.swing(entity, Math.atan2(cloud.x - x, z - cloud.z));
  }
}

/** The people of a unit, without what goes along with them. */
function membersOf({ count, unitIds, packed }: Frame, unit: number): number[] {
  const all: number[] = [];
  for (let i = 0; i < count; i++) {
    if (unitIds[i] === unit && !isCompanion(packed[i] ?? 0)) all.push(i);
  }
  return all;
}

function kindOf(kinds: readonly UnitKind[], frame: Frame, unit: number): UnitKind | undefined {
  const [first] = membersOf(frame, unit);
  return first === undefined ? undefined : kinds[kindIn(frame.packed[first] ?? 0)];
}

/** How long it is in the air. The rest of the flight is the movement before that. */
function airSeconds(kinds: readonly UnitKind[], frame: Frame, unit: number): number {
  const flight = kindOf(kinds, frame, unit)?.smoke?.flight_ms ?? 0;
  return Math.max(0.3, flight / 1000 - RELEASE_SECONDS);
}

function placeOf(frame: Frame, entity: number): Place | undefined {
  const i = frame.ids.subarray(0, frame.count).indexOf(entity);
  return i < 0 ? undefined : { x: frame.x[i] ?? 0, z: frame.z[i] ?? 0 };
}
