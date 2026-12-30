/** How every unit is doing. Knows nothing about the page. */

import { UnderFire } from "../minimap/marks.ts";
import { strengthOf } from "../render/health-bars.ts";
import type { UnitKind } from "../sim/module.ts";
import { isHealed, isJoined, Kept, type Tended } from "../sim/refuge.ts";
import {
  Gun,
  gunIn,
  hasTarget,
  healthIn,
  isCompanion,
  isInside,
  isLaying,
  isPinned,
  isResting,
  isWorking,
  kindIn,
  type Learned,
  Order,
  orderIn,
  ownerIn,
  Role,
  roleIn,
  type Snapshot,
} from "../sim/snapshot.ts";
import { another, one } from "../words.ts";

/** What lasts shorter than this is not worth a word, or words would flicker. */
const CALM_TICKS = 40;
/** What is left of a unit that should fall back, at the most. */
const WEAK_PERCENT = 50;
const WAITING = "Waiting for the others";

export interface UnitState {
  unit: number;
  owner: number;
  kind: number;
  /** The middle of its members. */
  x: number;
  z: number;
  /** Of everyone alive, in percent, best first. */
  health: number[];
  /** The same of what goes along with them, if they have that. */
  companion: number | undefined;
  pinned: boolean;
  /** It is being shot at. */
  struck: boolean;
  inside: boolean;
  /** It is on its way through a tunnel. */
  below: boolean;
  /** How many of it are above the ground, and the middle of those. */
  above: { x: number; z: number; people: number };
  /** It clears a structure, from inside or at the door. */
  clears: boolean;
  /** What is done about the gun of its team, or packed for those without one. */
  gun: Gun;
  /** That gun rests on the edge of something. */
  resting: boolean;
  firing: boolean;
  order: Order;
  /** It has had nothing to do for a while. */
  idle: boolean;
  /** The last ticks at which it had someone to shoot at, and anything to do. */
  firedAt: number;
  busyAt: number;
  /** What it got for its fights. Undefined for beginners. */
  learned: Learned | undefined;
  /** How it stands with its new people, while it is where they come. */
  tended: Tended | undefined;
  /** The last look at which it was there. */
  seenAt: number;
}

export type Plight =
  ("back" | "pinned" | "charge" | "held" | "fire") | ("joins" | "dig" | "build" | "grow" | "idle");

/** How far that has come what a unit digs or builds. */
export interface Progress {
  percent: number;
  /** It was finished before. */
  mending: boolean;
  /** Nobody told it to: it went on to this by itself. */
  another: boolean;
  /** The name of the kind of building that it works on, if it is one. */
  builds?: string | undefined;
  /** Whoever begins that is gone, and it goes on by itself. */
  grows?: boolean | undefined;
  /** What keeps it from working, in words. */
  waits?: string | undefined;
  /** Whom it guards, in words. */
  guards?: string | undefined;
}

export class Roster {
  readonly fire = new UnderFire();
  readonly units = new Map<number, UnitState>();
  #tended: readonly Tended[] = [];
  #left: number | undefined;
  #kinds: readonly UnitKind[] = [];
  #looks = 0;

  /**
   * Changes what it has instead of making it anew, as this runs all the time.
   * `now` is the time of the battle in milliseconds.
   */
  update(snapshot: Snapshot, kinds: readonly UnitKind[], now: number): void {
    this.#kinds = kinds;
    this.fire.update(snapshot, now);
    const { tick } = snapshot;
    const look = ++this.#looks;
    for (let i = 0; i < snapshot.count; i++) {
      const packed = snapshot.packed[i] ?? 0;
      const state = this.#stateOf(snapshot.unitIds[i] ?? -1, packed);
      if (state.seenAt !== look) begin(state, packed, look);
      const [x, z] = [snapshot.xOf(i), snapshot.zOf(i)];
      if (isCompanion(packed)) {
        state.companion = healthIn(snapshot.state[i] ?? 0);
        // The people come first, and count if any of them can be seen.
        if (state.health.length === 0) [state.x, state.z] = [x, z];
      } else {
        state.health.push(healthIn(snapshot.state[i] ?? 0));
        state.gun ||= gunIn(snapshot.state[i] ?? 0);
        state.resting ||= isResting(snapshot.state[i] ?? 0);
        state.x += x;
        state.z += z;
      }
      if (this.fire.has(snapshot.ids[i] ?? 0)) state.struck = true;
      const role = roleIn(packed);
      if (role !== Role.None) state.clears = true;
      // Nothing else has room for those who hold no buildings.
      const below =
        isInside(packed) && role !== Role.Inside && kinds[state.kind]?.can_garrison === false;
      if (!below && !isCompanion(packed)) {
        state.above.x += x;
        state.above.z += z;
        state.above.people++;
      }
      // Those who clear one do not hold it.
      if (isInside(packed) && role !== Role.Inside) {
        state.inside = true;
        state.below ||= below;
      }
      if (hasTarget(packed)) state.firedAt = tick;
      if (isWorking(packed)) state.busyAt = tick;
    }
    for (const [unit, state] of this.units) {
      if (state.seenAt !== look) {
        this.units.delete(unit);
        continue;
      }
      const people = Math.max(1, state.health.length);
      state.x /= people;
      state.z /= people;
      state.above.x /= Math.max(1, state.above.people);
      state.above.z /= Math.max(1, state.above.people);
      state.health.sort((a, b) => b - a);
      state.learned = snapshot.learned.get(unit);
      state.tended = this.#tended.find((one) => one.unit === unit);
      state.firing = tick - state.firedAt < CALM_TICKS;
      if (state.order !== Order.None || state.inside || state.struck) state.busyAt = tick;
      state.idle = !state.firing && tick - state.busyAt >= CALM_TICKS;
    }
  }

  /**
   * Those of the player's units that are where new people come, and how many of
   * these can still come. That is undefined if there is no such place.
   */
  tend(tended: readonly Tended[], left: number | undefined): void {
    [this.#tended, this.#left] = [tended, left];
    for (const state of this.units.values()) {
      state.tended = tended.find(({ unit }) => unit === state.unit);
    }
  }

  /** Whether a unit has lost so much that it should fall back, and it would help. */
  shouldGo(state: UnitState): boolean {
    if (this.#left === undefined || state.order === Order.FallBack || state.tended) return false;
    if (this.#kinds[state.kind]?.falls_back === false) return false;
    const members = this.#kinds[state.kind]?.members ?? 1;
    // Engineers repair vehicles, however many people have come.
    if (this.#kinds[state.kind]?.steers) return (state.health[0] ?? 0) <= WEAK_PERCENT;
    return this.#left > 0 && (state.health.length * 100) / members <= WEAK_PERCENT;
  }

  /** Units of a player that could dig or build and have nothing to do. */
  idle(player: number): number[] {
    const idle: number[] = [];
    for (const { unit, owner, kind, idle: resting } of this.units.values()) {
      if (resting && owner === player && worksIn(this.#kinds[kind])) idle.push(unit);
    }
    return idle.sort((a, b) => a - b);
  }

  /**
   * Everybody of a player who fights. Those in a bunker are not among them: any
   * order to go somewhere would bring them out.
   */
  army(player: number): number[] {
    const army: number[] = [];
    for (const { unit, owner, kind, inside } of this.units.values()) {
      if (owner === player && !inside && !worksIn(this.#kinds[kind])) army.push(unit);
    }
    return army.sort((a, b) => a - b);
  }

  /** Those of some units whose gun would have to be packed up first. */
  atGuns(units: readonly number[]): number[] {
    return units.filter((unit) => {
      const gun = this.units.get(unit)?.gun;
      return gun === Gun.settingUp || gun === Gun.ready;
    });
  }

  /** The kinds of some units, each once. */
  kindsOf(units: readonly number[]): number[] {
    const kinds = new Set(units.flatMap((unit) => this.units.get(unit)?.kind ?? []));
    return [...kinds].sort((a, b) => a - b);
  }

  /** For a new battle. */
  clear(): void {
    this.units.clear();
    this.fire.clear();
    this.tend([], undefined);
  }

  #stateOf(unit: number, packed: number): UnitState {
    const known = this.units.get(unit);
    if (known) return known;
    const [firedAt, busyAt, seenAt] = [-CALM_TICKS, -CALM_TICKS, -1];
    const made: UnitState = {
      unit,
      owner: ownerIn(packed),
      kind: kindIn(packed),
      x: 0,
      z: 0,
      health: [],
      companion: undefined,
      pinned: false,
      struck: false,
      inside: false,
      below: false,
      above: { x: 0, z: 0, people: 0 },
      clears: false,
      gun: Gun.packed,
      resting: false,
      firing: false,
      order: Order.None,
      idle: false,
      firedAt,
      busyAt,
      learned: undefined,
      tended: undefined,
      seenAt,
    };
    this.units.set(unit, made);
    return made;
  }
}

function begin(state: UnitState, packed: number, look: number): void {
  state.seenAt = look;
  state.health.length = state.x = state.z = 0;
  state.above.x = state.above.z = state.above.people = 0;
  state.companion = undefined;
  state.pinned = isPinned(packed);
  state.order = orderIn(packed);
  state.struck = state.inside = state.below = state.clears = state.resting = false;
  state.gun = Gun.packed;
}

/** What goes along with a unit. Its health is 0 once it is lost. */
export interface Companion {
  name: string;
  health: number;
}

/** Undefined for units that have none from the beginning. */
export function companionOf(state: UnitState, kinds: readonly UnitKind[]): Companion | undefined {
  const kind = kinds[kinds[state.kind]?.companion ?? -1];
  return kind && { name: kind.name, health: state.companion ?? 0 };
}

export const worksIn = (kind: UnitKind | undefined): boolean =>
  kind !== undefined && (kind.digs || kind.can_build);

/** The next one after the last, and the first again after all of them. */
export function nextIdle(idle: readonly number[], last: number | undefined): number | undefined {
  return idle.find((unit) => last !== undefined && unit > last) ?? idle[0];
}

/**
 * Whom the key for the whole army selects: everybody, and if they are selected
 * already, only those who hold no position that they would have to give up.
 */
export function nextArmy(
  selected: readonly number[],
  army: readonly number[],
  holding: ReadonlySet<number>,
): readonly number[] {
  const free = army.filter((unit) => !holding.has(unit));
  const all = selected.length === army.length && army.every((unit, i) => unit === selected[i]);
  return all && free.length > 0 ? free : army;
}

/** For whoever has just selected the whole army, or all of it but those who hold something. */
export function aboutHolding(
  trenches: readonly number[],
  guns: readonly number[],
  left: boolean,
): string {
  const others = guns.filter((unit) => !trenches.includes(unit)).length;
  const count = trenches.length + others;
  if (count === 0) return "";
  const where = [trenches.length > 0 && "in trenches", others > 0 && "at guns"];
  const there = where.filter((words) => words).join(" or ");
  return left
    ? `${count} ${there} left out. G takes them too`
    : `${count} of them ${there}. G leaves those out`;
}

/** For those selected who stand still, so that this does not look like an order refused. */
export function aboutWaiting(units: readonly number[], roster: Roster): string {
  const wait = units.filter((unit) => roster.units.get(unit)?.order === Order.Wait).length;
  if (wait === 0) return "";
  if (wait === units.length) return WAITING;
  return `${wait} of them ${wait === 1 ? "waits" : "wait"} for the others`;
}

/** The kind before or after the one picked out. Undefined if there is only one. */
export function nextKind(
  kinds: readonly number[],
  picked: number | undefined,
  by: 1 | -1,
): number | undefined {
  if (kinds.length < 2) return undefined;
  if (by > 0) return kinds.find((kind) => kind > (picked ?? -1)) ?? kinds[0];
  return kinds.findLast((kind) => kind < (picked ?? Infinity)) ?? kinds.at(-1);
}

/**
 * The one thing about a unit that matters most now. `works` is for those who dig
 * or build, and `turns` for those who turn into what they build.
 */
export function plightOf(state: UnitState, works: boolean, turns = false): Plight | undefined {
  if (state.order === Order.FallBack) return "back";
  if (state.pinned) return "pinned";
  if (state.order === Order.Charge) return "charge";
  if (state.order === Order.Hold) return "held";
  if (state.struck) return "fire";
  if (getsBetter(state)) return "joins";
  // The spade stands for all that is laid too, until that has signs of its own.
  if (state.order === Order.Dig || isLaying(state.order)) return "dig";
  if (state.order === Order.Build && turns) return "grow";
  if (state.order === Order.Build || state.order === Order.Mend) return "build";
  return works && state.idle ? "idle" : undefined;
}

/** Whether somebody comes to a unit, or treats its wounded. */
export const getsBetter = ({ tended }: Pick<UnitState, "tended">): boolean =>
  tended !== undefined && (isJoined(tended) || isHealed(tended));

/** What is said of a unit that waits where new people come. */
function waiting(tended: Tended): string {
  if (isJoined(tended)) {
    const who = tended.companion ? "New drone" : "Next soldier";
    return `${who} in ${Math.max(1, tended.seconds)} s`;
  }
  if (isHealed(tended)) return `Getting patched up, ${tended.health}%`;
  const what = tended.has < tended.full ? "Nobody comes" : "Not patched up";
  switch (tended.kept) {
    case Kept.underFire:
      return `${what} while they are shot at`;
    case Kept.enemyNear:
      return `${what}: enemy too close`;
    case Kept.mapFull:
      return "Nobody comes: the map is full";
    default:
      return "Nobody left to come";
  }
}

export function doing(state: UnitState, progress?: Partial<Progress>): string {
  const where = state.inside ? " in a bunker" : "";
  // Whatever else happens to them, this is what they do.
  if (state.order === Order.FallBack) return "Falling back";
  if (state.below || (state.inside && state.order === Order.Pass))
    return state.order === Order.Build ? "Digging a tunnel" : "In a tunnel";
  if (state.pinned) return `Pinned down${where}`;
  if (state.order === Order.Hold) {
    const { waits = "" } = progress ?? {};
    return `Holding fire${waits && `: ${waits.charAt(0).toLowerCase()}${waits.slice(1)}`}`;
  }
  if (state.order === Order.Charge) return "Charging a trench";
  if (state.struck) return `Under fire${where}`;
  if (state.gun === Gun.settingUp) return "Setting up the gun";
  if (state.gun === Gun.packingUp) return "Packing up the gun";
  const share = progress?.percent === undefined ? "" : `, ${progress.percent}%`;
  const which = progress?.another ? "another" : "a";
  switch (state.order) {
    case Order.Dig:
      if (progress?.waits) return progress.waits;
      return `${progress?.mending ? "Mending" : "Digging"} ${which} trench${share}`;
    case Order.LayWall:
      if (progress?.waits) return progress.waits;
      if (progress?.mending) return `Mending ${which} low wall${share}`;
      return `Laying ${progress?.another ? "more " : ""}sandbags${share}`;
    case Order.LayWire:
      if (progress?.waits) return progress.waits;
      if (progress?.mending) return `Mending ${progress.another ? "other " : ""}wire${share}`;
      return `Laying ${progress?.another ? "more " : ""}wire${share}`;
    case Order.LayMines:
      if (progress?.waits) return progress.waits;
      return `Laying ${progress?.another ? "more " : ""}mines${share}`;
    case Order.Build:
      if (progress?.waits) return progress.waits;
      if (!progress?.builds) return "Building";
      if (progress.grows) return `Going to grow ${one({ name: progress.builds })}`;
      return (
        (progress.mending ? "Mending " : "Building ") +
        (progress.another ? another : one)({ name: progress.builds }) +
        share
      );
    case Order.Mend:
      return `Repairing ${progress?.builds ? one({ name: progress.builds }) : "a vehicle"}${share}`;
    case Order.Enter:
      return "Going into a bunker";
    case Order.Pass:
      return "Going into a tunnel";
    case Order.Move:
      return "Moving";
    case Order.Patrol:
      return "Patrolling";
    case Order.Guard:
      return `Guarding${progress?.guards ? ` ${progress.guards}` : ""}`;
    case Order.FireAt:
      return "Firing at a place";
    case Order.Smoke:
      return "Laying smoke";
    case Order.Grenade:
      return "Throwing a grenade";
    case Order.Attack:
      if (state.clears) return "Clearing a bunker";
      return state.firing ? "Firing" : "Attacking";
    case Order.Raze:
      return state.firing ? "Firing" : "Tearing down a building";
    case Order.Wait:
      return WAITING;
    default:
      if (state.firing) return `Firing${state.inside ? " from a bunker" : ""}`;
      if (state.inside) return "In a bunker";
      if (state.tended) return waiting(state.tended);
      if (state.gun !== Gun.ready) return "Waiting for orders";
      return `Gun ready${state.resting ? " on an edge" : ""}`;
  }
}

/**
 * The selected units as they are shown in a row: one by one, or by kind if
 * more than `most` would be needed.
 */
export function arrange(units: readonly number[], roster: Roster, most: number): number[][] {
  const known = units.flatMap((unit) => roster.units.get(unit) ?? []);
  known.sort((a, b) => a.kind - b.kind || a.unit - b.unit);
  if (known.length <= most) return known.map(({ unit }) => [unit]);
  const kinds = new Map<number, number[]>();
  for (const { kind, unit } of known) {
    const alike = kinds.get(kind);
    if (alike) alike.push(unit);
    else kinds.set(kind, [unit]);
  }
  return [...kinds.values()];
}

export interface Summary {
  /** The commonest one. */
  kind: number;
  size: number;
  /** What is left of all of them together, in percent. */
  strength: number;
  struck: boolean;
  /** How many are pinned down. */
  pinned: number;
  /** How many should fall back. */
  weak: number;
  best: Best | undefined;
}

/** The highest level that some units have reached, and how many of them have. */
export interface Best {
  level: number;
  count: number;
}

/** Undefined if all of them are beginners. */
export function bestOf(states: readonly Pick<UnitState, "learned">[]): Best | undefined {
  const levels = states.map(({ learned }) => learned?.level ?? 0);
  const level = Math.max(...levels);
  return level > 0 ? { level, count: levels.filter((some) => some === level).length } : undefined;
}

/** Undefined if none of them is there any more. */
export function summarise(
  units: readonly number[],
  roster: Roster,
  kinds: readonly UnitKind[],
): Summary | undefined {
  const known = units.flatMap((unit) => roster.units.get(unit) ?? []);
  if (known.length === 0) return undefined;
  const counts = new Map<number, number>();
  let [strength, pinned, weak] = [0, 0, 0];
  for (const state of known) {
    counts.set(state.kind, (counts.get(state.kind) ?? 0) + 1);
    strength += strengthOf(state.health, kinds[state.kind]?.members ?? 1);
    if (state.pinned) pinned++;
    if (roster.shouldGo(state)) weak++;
  }
  const [[kind] = [0]] = [...counts].sort(([a, n], [b, m]) => m - n || a - b);
  return {
    kind,
    size: known.length,
    strength: Math.max(1, Math.round(strength / known.length)),
    struck: known.some(({ struck }) => struck),
    pinned,
    weak,
    best: bestOf(known),
  };
}
