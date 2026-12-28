/** Finds what the player should hear about in a match. Knows nothing about the page. */

import type { AlertKind, News } from "../alerts/lookout.ts";
import type { Structure } from "../sim/structures.ts";
import type { PointView } from "./stand.ts";

/** Whoever has heard of an attack on a building does not hear of it again for so long. */
const CALM_S = 40;

type Building = Pick<Structure, "id" | "kind" | "owner" | "finished" | "health" | "x" | "z">;

export class MatchNews {
  readonly #player: number;
  #points: readonly PointView[] | undefined;
  #health = new Map<number, number>();
  /** Buildings of ours that are not finished. */
  #growing = new Set<number>();
  readonly #told = new Map<number, number>();

  constructor(player: number) {
    this.#player = player;
  }

  /** For a new battle. */
  clear(): void {
    this.#points = undefined;
    this.#health.clear();
    this.#growing.clear();
    this.#told.clear();
  }

  /**
   * What is new since the last look. `now` is in seconds of the battle, and `grows`
   * are the kinds of buildings that are finished without anybody who could report it.
   */
  look(
    now: number,
    points: readonly PointView[],
    structures: readonly Building[],
    grows: ReadonlySet<number> = new Set(),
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
    for (const { id, kind, owner, finished, health, x, z } of structures) {
      if (owner !== this.#player) continue;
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
