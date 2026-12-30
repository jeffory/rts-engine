/**
 * Finds what the player should be told, because it matters and is not on the
 * screen. Knows nothing about the page. All times are those of the battle.
 */

import type { Learned } from "../sim/snapshot.ts";
import type { Structure } from "../sim/structures.ts";
import type { Place } from "../works.ts";

export type AlertKind =
  | "attack"
  | "lost"
  | "bunker"
  | "fallen"
  | "post"
  | "help"
  | "work"
  | "better"
  // Only in a match, see `match/news.ts`.
  | "raid"
  | "tunnel"
  | "grown"
  | "learned"
  | "point-ours"
  | "point-losing"
  | "point-lost";

export interface Member {
  unit: number;
  kind: number;
}

export interface News extends Place {
  kind: AlertKind;
  /** Whom it is about, if it is about units. */
  units: readonly Member[];
  /** It adds these units to a fight that was told already. */
  joins: boolean;
  /** Which building it is about, of which kind it is, and what is left of it. */
  structure?: number;
  built?: number;
  percent?: number;
  /** The name of the place that it is about. */
  place?: string;
  /** What that place brings in a minute. */
  income?: number;
  /** What else there is to say. */
  says?: string;
}

/** What has to be known about a unit. */
export interface Watched extends Member, Place {
  owner: number;
  /** It is being shot at. */
  struck: boolean;
  /** Undefined for beginners. */
  learned?: Learned | undefined;
}

export interface Scene {
  units: Iterable<Watched>;
  structures: readonly Pick<
    Structure,
    "id" | "kind" | "owner" | "holder" | "finished" | "health" | "x" | "z"
  >[];
  /** The post, while the enemy has it to themselves. */
  taken: Place | undefined;
  /** Units that have just finished all their work. */
  through: readonly number[];
  /** The last level that there is, or 0. */
  highest: number;
  /** The kinds of units that turn into a building. */
  turns: ReadonlySet<number>;
}

/** What happens no further apart than this happens in one place. */
export const NEAR_M = 40;
/** A fight is over when nobody was hit for this long. The next shot begins another one. */
const CALM_TICKS = 600;
/** A building is in danger from here on, which is also when it begins to smoke. */
const DANGER = 50;
/** Whoever turns into a building was no further from the middle of it than this. */
const TURNED_M = 12;
/** For how long nobody knows, as a building that was just begun has nothing to show. */
const TURNED_TICKS = 40;
/** It has to be mended this far before it can be in danger again. */
const SAFE = 75;

interface Built extends Place {
  /** Its kind. */
  built: number;
  health: number;
}

interface Fight extends Place {
  last: number;
  told: boolean;
}

const apart = (a: Place, b: Place): number => Math.hypot(a.x - b.x, a.z - b.z);

export class Lookout {
  readonly #player: number;
  /** Our units at the last look. Undefined before the first one. */
  #units: Map<number, Watched> | undefined;
  #fights: Fight[] = [];
  /** The fight that a unit is in, and when it was last hit. */
  readonly #fighting = new Map<number, { fight: Fight; at: number }>();
  /** What is left of our buildings. */
  #buildings = new Map<number, Built>();
  readonly #warned = new Set<number>();
  /** Buildings of ours that somebody has begun. */
  #begun = new Set<number>();
  /** Those who have either turned into a building or died, and since when. */
  #turning: { one: Watched; since: number; late: boolean }[] = [];
  #post = { told: false, taken: Number.NEGATIVE_INFINITY };

  constructor(player: number) {
    this.#player = player;
  }

  /** For a new battle. */
  clear(): void {
    this.#units = undefined;
    this.#fights = [];
    this.#fighting.clear();
    this.#buildings.clear();
    this.#warned.clear();
    this.#begun.clear();
    this.#turning = [];
    this.#post = { told: false, taken: Number.NEGATIVE_INFINITY };
  }

  /** What is new since the last look and cannot be seen. */
  look(tick: number, scene: Scene, sees: (x: number, z: number) => boolean): News[] {
    const hidden = ({ x, z }: Place) => !sees(x, z);
    const ours = [...scene.units].filter(({ owner }) => owner === this.#player);
    const known = this.#units;
    // The roster changes its own ones.
    this.#units = new Map(ours.map((one) => [one.unit, { ...one }]));
    const now = this.#units;
    const missing = [...(known?.values() ?? [])].filter(({ unit }) => !now.has(unit));
    const gone = missing.filter(({ kind }) => !scene.turns.has(kind));
    const died = this.#notTurned(tick, scene, missing);
    const fresh = known ? ours.filter(({ unit }) => !known.has(unit)) : [];
    const through = scene.through.flatMap((unit) => now.get(unit) ?? []);
    const tops = ({ learned }: Watched) => learned !== undefined && learned.level >= scene.highest;
    const better = ours.filter((one) => {
      const before = known?.get(one.unit);
      return before && tops(one) && !tops(before);
    });
    for (const { unit } of missing) this.#fighting.delete(unit);
    return [
      ...gather("help", fresh.filter(hidden)),
      ...gather("work", through.filter(hidden)),
      ...gather("better", better.filter(hidden)),
      ...this.#hits(tick, ours, hidden),
      ...this.#damage(scene.structures, hidden),
      ...gather("lost", [...gone, ...died].filter(hidden)),
      ...this.#standing(tick, scene.taken, hidden),
    ];
  }

  /** Those who could have turned into a building and are dead. It is known a moment later. */
  #notTurned(tick: number, { structures, turns }: Scene, missing: readonly Watched[]): Watched[] {
    const ours = structures.filter((s) => s.owner === this.#player && s.health > 0);
    const sites = ours.filter(({ id }) => !this.#begun.has(id));
    this.#begun = new Set(ours.map(({ id }) => id));
    for (const one of missing) {
      if (turns.has(one.kind)) this.#turning.push({ one, since: tick, late: false });
    }
    const died: Watched[] = [];
    this.#turning = this.#turning.filter((some) => {
      const { one, since, late } = some;
      const site = sites.findIndex((site) => apart(site, one) <= TURNED_M);
      if (site >= 0) {
        // Each of them is only one of those.
        sites.splice(site, 1);
        return false;
      }
      // One more look, because the buildings come a little later than the units.
      some.late = tick - since >= TURNED_TICKS;
      if (!late) return true;
      died.push(one);
      return false;
    });
    return died;
  }

  /**
   * A fight stays where it began. If it went along with everybody who joins, a
   * whole front would be one, and nobody would hear of its other end.
   */
  #hits(tick: number, ours: readonly Watched[], hidden: (at: Place) => boolean): News[] {
    const news: News[] = [];
    this.#fights = this.#fights.filter(({ last }) => tick - last <= CALM_TICKS);
    for (const { unit, kind, x, z, struck } of ours) {
      if (!struck) continue;
      const before = this.#fighting.get(unit);
      let fight = before && tick - before.at <= CALM_TICKS ? before.fight : undefined;
      if (!fight) {
        const at = { x, z };
        fight = this.#fights.find((other) => apart(other, at) <= NEAR_M);
        const joins = fight !== undefined;
        if (!fight) {
          fight = { x, z, last: tick, told: hidden(at) };
          this.#fights.push(fight);
        }
        if (fight.told && hidden(at)) {
          news.push({ kind: "attack", x, z, units: [{ unit, kind }], joins });
        }
      }
      fight.last = tick;
      this.#fighting.set(unit, { fight, at: tick });
    }
    return news;
  }

  #damage(structures: Scene["structures"], hidden: (at: Place) => boolean): News[] {
    const news: News[] = [];
    const now = new Map<number, Built>();
    for (const { id, kind: built, owner, holder, finished, health, x, z } of structures) {
      if (!finished || (holder ?? owner) !== this.#player) continue;
      now.set(id, { x, z, built, health });
      if (health >= SAFE) this.#warned.delete(id);
      const hit = health < (this.#buildings.get(id)?.health ?? 0);
      if (!hit || health >= DANGER || this.#warned.has(id) || !hidden({ x, z })) continue;
      this.#warned.add(id);
      const about = { units: [], joins: false, structure: id, built, percent: health };
      news.push({ kind: "bunker", x, z, ...about });
    }
    const all = new Set(structures.map(({ id }) => id));
    for (const [id, { x, z, built }] of this.#buildings) {
      if (all.has(id) || !hidden({ x, z })) continue;
      news.push({ kind: "fallen", x, z, units: [], joins: false, structure: id, built });
    }
    this.#buildings = now;
    return news;
  }

  #standing(tick: number, taken: Place | undefined, hidden: (at: Place) => boolean): News[] {
    if (!taken) return [];
    const post = this.#post;
    if (tick - post.taken > CALM_TICKS) post.told = false;
    post.taken = tick;
    if (post.told || !hidden(taken)) return [];
    post.told = true;
    return [{ kind: "post", x: taken.x, z: taken.z, units: [], joins: false }];
  }
}

/** One piece of news for each place where some of these are, in the middle of them. */
function gather(kind: AlertKind, units: readonly (Member & Place)[]): News[] {
  const groups: (Member & Place)[][] = [];
  for (const one of units) {
    const group = groups.find(([first]) => first && apart(first, one) <= NEAR_M);
    if (group) group.push(one);
    else groups.push([one]);
  }
  return groups.map((group) => ({
    kind,
    x: group.reduce((sum, { x }) => sum + x, 0) / group.length,
    z: group.reduce((sum, { z }) => sum + z, 0) / group.length,
    units: group.map(({ unit, kind }) => ({ unit, kind })),
    joins: false,
  }));
}
