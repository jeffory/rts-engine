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
import { ownKinds, which } from "../sim/kinds.ts";
import type { Structure } from "../sim/structures.ts";
import { MatchNews } from "./news.ts";
import { PointSigns } from "./point-signs.ts";
import { Purse } from "./purse.ts";
import { Quarters } from "./quarters.ts";
import { Score } from "./score.ts";
import {
  calledIn,
  type PointView,
  pointsOf,
  type Stand,
  schoolOf,
  standOf,
  standsOf,
  tasksOf,
} from "./stand.ts";

/** An enemy building this close to their base is the base, and needs no sign. */
const NEAR_M = 12;
/** How often it is found out which point the mouse is on. */
const POINT_MS = 100;

export interface MatchParts {
  view: View;
  sim: SimClient;
  player: Player;
  alerts: Alerts;
  minimap: Minimap;
}

export class MatchSight {
  readonly #parts: MatchParts;
  readonly #signs = new PointSigns();
  readonly #purse = new Purse();
  readonly #score = new Score();
  readonly quarters: Quarters;
  readonly #news = new MatchNews(PLAYER);
  /** What it was last brought up to date with. */
  #seen: readonly unknown[] = [];
  #pointed: string | undefined;
  #nextPoint = 0;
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
      tooDear: (price) => this.#purse.tooDear(price),
      noRoom: () => this.#purse.noRoom(),
      enough: (most) => this.#purse.enough(most),
      tooEarly: (lacks) => this.#purse.tooEarly(lacks),
      centre: ({ x, z }) => view.rig.glide(x, z),
    });
    player.quarters = this.quarters;
    player.tooDear = (price) => this.#purse.tooDear(price);
    player.tooEarly = (lacks) => this.#purse.tooEarly(lacks);
    page.prepend(this.#signs.element);
    page.append(this.#purse.element, this.#score.element);
  }

  /** For a new battle. */
  clear(): void {
    this.#news.clear();
    this.#purse.clear();
    this.#seen = [];
    this.quarters.choose();
  }

  /** Call once per drawn frame, after the player's own part. */
  frame(seconds: number): void {
    const { view, sim, player } = this.#parts;
    const { newest } = sim.playback;
    const all = player.structures.all;
    const { version } = player.selection;
    // Whoever selects units is done with the building.
    if (player.selection.size > 0 && this.quarters.chosen.length > 0) this.quarters.choose();
    const now = [newest, all, version, this.quarters.chosen.map(({ id }) => id).join()];
    if (now.some((part, i) => part !== this.#seen[i])) {
      this.#seen = now;
      this.#update(newest, all);
    }
    view.points.frame(seconds);
    if (this.points.length === 0) return;
    const time = performance.now();
    if (time >= this.#nextPoint) {
      this.#nextPoint = time + POINT_MS;
      this.#pointed = this.#pointAt(player.pointer);
    }
    this.#signs.frame(view, this.#pointed, view.showsAll);
  }

  /** The name of the point whose ring the mouse is in. */
  #pointAt(pointer: { x: number; y: number } | undefined): string | undefined {
    const at = pointer && this.#parts.view.groundAt(pointer.x, pointer.y);
    if (!at) return undefined;
    return this.points.find(({ x, z, radius }) => Math.hypot(x - at.x, z - at.z) <= radius)?.name;
  }

  #update(newest: SimClient["playback"]["newest"], all: readonly Structure[]): void {
    const { view, sim, player, alerts, minimap } = this.#parts;
    // Whoever only watches has no side, and sees how both of them stand.
    const both = sim.watched ? standsOf(sim.info, newest, all) : [];
    const stand = sim.watched ? undefined : standOf(sim.info, newest, PLAYER, all, newest);
    this.stand = stand;
    const [shown = stand] = both;
    this.points = shown ? pointsOf(shown, PLAYER) : [];
    player.stand = stand;
    const stands = stand ? [stand] : both;
    view.moving.tasks = new Map(stands.flatMap((one) => [...tasksOf(one, all)]));
    this.#score.update(both);
    const { info } = sim;
    this.#purse.update(stand, info?.unit_kinds ?? [], info ? ownKinds(info) : []);
    this.#signs.show(this.points, both[0] && calledIn(both[0].match, PLAYER));
    this.quarters.update(stand, sim.info, all);
    // Other battles have nothing to choose.
    if (!stand) this.quarters.element.remove();
    else if (!this.quarters.element.isConnected) player.showInBar(this.quarters.element);
    const rallies = this.quarters.chosen.flatMap((from) => {
      const to = stand && schoolOf(stand, from.id)?.rally;
      return to ? [{ from, to }] : [];
    });
    view.points.show(this.points, rallies);
    minimap.points = this.points;
    minimap.bases = this.#unseenBases(stand, all);
    if (!stand || !newest || stand.ledger.outcome) return;
    const seconds = newest.tick / TICKS_PER_SECOND;
    const grows = which(sim.info?.structures ?? [], ({ grows }) => grows);
    alerts.tell(...this.#news.lessons(stand));
    const tunnels = which(sim.info?.structures ?? [], ({ tunnel }) => tunnel);
    const news = this.#news.look(seconds, this.points, all, grows, tunnels);
    for (const some of news) alerts.tell(some);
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
