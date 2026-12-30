/** Finds what the player should hear about in a match. Knows nothing about the page. */

import type { AlertKind, News } from "../alerts/lookout.ts";
import { gainsOf } from "../sight/rank.ts";
import type { Structure } from "../sim/structures.ts";
import { label } from "../words.ts";
import type { PointView, Stand } from "./stand.ts";

/** Whoever has heard of an attack on a building does not hear of it again for so long. */
const CALM_S = 40;
/** Whoever comes out of a tunnel this close to one of ours, in metres, is there at once. */
const CLOSE_M = 75;

type Building = Pick<Structure, "id" | "kind" | "owner" | "finished" | "health" | "x" | "z">;

export class MatchNews {
  readonly #player: number;
  #points: readonly PointView[] | undefined;
  #health = new Map<number, number>();
  /** Buildings of ours that are not finished. */
  #growing = new Set<number>();
  readonly #told = new Map<number, number>();
  /** The tunnel mouths of the enemy that were told. */
  readonly #mouths = new Set<number>();
  #level: number | undefined;

  constructor(player: number) {
    this.#player = player;
  }

  /** For a new battle. */
  clear(): void {
    this.#points = undefined;
    this.#health.clear();
    this.#growing.clear();
    this.#told.clear();
    this.#mouths.clear();
    this.#level = undefined;
  }

  /** Whether the whole side of the player has got better since the last look. */
  lessons({ ours, ledger }: Pick<Stand, "ours" | "ledger">): News[] {
    const { level } = ledger.learned;
    const before = this.#level ?? level;
    this.#level = level;
    const reached = ours.learns?.[level - 1];
    if (level <= before || !reached) return [];
    const [x, z] = ours.base_cm;
    const place = `${label(ours.side, 1)} ${reached.name.toLowerCase()}`;
    const says = gainsOf(reached);
    return [{ kind: "learned", x: x / 100, z: z / 100, units: [], joins: false, place, says }];
  }

  /**
   * What is new since the last look. `now` is in seconds of the battle, and `grows`
   * are the kinds of buildings that are finished without anybody who could report it,
   * and `tunnels` those out of which somebody can come.
   */
  look(
    now: number,
    points: readonly PointView[],
    structures: readonly Building[],
    grows: ReadonlySet<number> = new Set(),
    tunnels: ReadonlySet<number> = new Set(),
  ): News[] {
    const before = this.#points;
    this.#points = points;
    const news: News[] = [];
    const say = (kind: AlertKind, { x, z }: { x: number; z: number }, more: Partial<News>) =>
      news.push({ kind, x, z, units: [], joins: false, ...more });
    points.forEach((point, i) => {
      const last = before?.[i];
      if (!last) return;
      const place = { place: point.name, income: point.income };
      if (point.owner === "ours" && last.owner !== "ours") say("point-ours", point, place);
      else if (last.owner !== "ours") return;
      else if (point.owner !== "ours") say("point-lost", point, place);
      else if (point.taker === "theirs" && last.taker !== "theirs")
        say("point-losing", point, place);
    });
    const known = this.#health;
    this.#health = new Map();
    const growing = this.#growing;
    this.#growing = new Set();
    const ours = structures.filter(({ owner }) => owner === this.#player);
    for (const { id, kind, owner, finished, health, x, z } of structures) {
      if (owner !== this.#player) {
        const isNew = tunnels.has(kind) && !this.#mouths.has(id);
        if (isNew && ours.some((one) => Math.hypot(one.x - x, one.z - z) <= CLOSE_M)) {
          this.#mouths.add(id);
          say("tunnel", { x, z }, { structure: id, built: kind });
        }
        continue;
      }
      this.#health.set(id, health);
      if (!finished) this.#growing.add(id);
      else if (growing.has(id) && grows.has(kind))
        say("grown", { x, z }, { structure: id, built: kind });
      // Unfinished ones have less because they are not up yet, but never less than before.
      const hit = health < (known.get(id) ?? health);
      if (!hit || now - (this.#told.get(id) ?? Number.NEGATIVE_INFINITY) < CALM_S) continue;
      this.#told.set(id, now);
      if (finished) say("raid", { x, z }, { structure: id, built: kind, percent: health });
    }
    return news;
  }
}
