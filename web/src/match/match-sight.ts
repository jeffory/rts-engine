/**
 * Everything that the page has only in a match. The parts are in files of their
 * own, and this one tells them how it stands.
 */

import type { Alerts } from "../alerts.ts";
import type { Minimap } from "../minimap.ts";
import { PLAYER, type Player } from "../player.ts";
import type { View } from "../render/view.ts";
import type { SimClient } from "../sim/client.ts";
import { TICKS_PER_SECOND } from "../sim/interpolator.ts";
import type { Structure } from "../sim/structures.ts";
import { MatchNews } from "./news.ts";
import { PointNames } from "./point-names.ts";
import { Purse } from "./purse.ts";
import { Quarters } from "./quarters.ts";
import { type PointView, pointsOf, type Stand, standOf } from "./stand.ts";

/** An enemy building this close to their base is the base, and needs no sign. */
const NEAR_M = 12;

export interface MatchParts {
  view: View;
  sim: SimClient;
  player: Player;
  alerts: Alerts;
  minimap: Minimap;
}

export class MatchSight {
  readonly #parts: MatchParts;
  readonly #names = new PointNames();
  readonly #purse = new Purse();
  readonly quarters: Quarters;
  readonly #news = new MatchNews(PLAYER);
  /** What it was last brought up to date with. */
  #seen: readonly unknown[] = [];
  points: readonly PointView[] = [];
  stand: Stand | undefined;

  constructor(parts: MatchParts, page: HTMLElement) {
    this.#parts = parts;
    const { player, view } = parts;
    this.quarters = new Quarters({
      player: PLAYER,
      idle: () => player.selection.size === 0,
      order: (action) => player.order(action),
      refused: () => player.refused(),
      centre: ({ x, z }) => view.rig.glide(x, z),
    });
    player.quarters = this.quarters;
    page.prepend(this.#names.element);
    page.append(this.#purse.element);
  }

  /** For a new battle. */
  clear(): void {
    this.#news.clear();
    this.#seen = [];
    this.quarters.choose(undefined);
  }

  /** Call once per drawn frame, after the player's own part. */
  frame(seconds: number): void {
    const { view, sim, player } = this.#parts;
    const { newest } = sim.playback;
    const all = player.structures.all;
    const { version } = player.selection;
    // Whoever selects units is done with the building.
    if (player.selection.size > 0 && this.quarters.chosen) this.quarters.choose(undefined);
    const now = [newest, all, version, this.quarters.chosen?.id];
    if (now.some((part, i) => part !== this.#seen[i])) {
      this.#seen = now;
      this.#update(newest, all);
    }
    view.points.frame(seconds);
    this.#names.frame(view);
  }

  #update(newest: SimClient["playback"]["newest"], all: readonly Structure[]): void {
    const { view, sim, player, alerts, minimap } = this.#parts;
    const stand = standOf(sim.info, newest, PLAYER);
    this.stand = stand;
    this.points = stand ? pointsOf(stand, PLAYER) : [];
    player.stand = stand;
    this.#purse.update(stand);
    this.#names.show(this.points);
    this.quarters.update(stand, sim.info, all);
    // Other battles have nothing to choose.
    if (!stand) this.quarters.element.remove();
    else if (!this.quarters.element.isConnected) player.showInBar(this.quarters.element);
    const { chosen } = this.quarters;
    const school = stand?.ledger.schools.find(({ structure }) => structure === chosen?.id);
    const rally = chosen && school?.rally && { from: chosen, to: school.rally };
    view.points.show(this.points, rally);
    minimap.points = this.points;
    minimap.bases = this.#unseenBases(stand, all);
    if (!stand || !newest || stand.ledger.outcome) return;
    const seconds = newest.tick / TICKS_PER_SECOND;
    for (const news of this.#news.look(seconds, this.points, all)) alerts.tell(news);
  }

  /** Where everybody knows that the enemy's base is, before anybody has seen it. */
  #unseenBases(stand: Stand | undefined, all: readonly Structure[]): { x: number; z: number }[] {
    const theirs = stand?.match.sides.filter(({ player }) => player !== PLAYER) ?? [];
    const bases = theirs.map(({ base_cm: [x, z] }) => ({ x: x / 100, z: z / 100 }));
    return bases.filter(({ x, z }) =>
      all.every((s) => s.owner === PLAYER || Math.hypot(s.x - x, s.z - z) > NEAR_M),
    );
  }
}
