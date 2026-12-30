/**
 * Tells the player what happens elsewhere: with a line above the minimap, a mark
 * on it and a sound. A key and a click lead there.
 */

import { Calls } from "./alerts/calls.ts";
import { AlertLines } from "./alerts/lines.ts";
import { type Alert, AlertLog } from "./alerts/log.ts";
import { type AlertKind, Lookout, type News } from "./alerts/lookout.ts";
import type { Battle } from "./battle.ts";
import { keys } from "./keys.ts";
import { PLAYER, type Player } from "./player.ts";
import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import { learnsTogether, which } from "./sim/kinds.ts";

export class Alerts {
  readonly log = new AlertLog();
  /** Told what an alert is about when it has to be heard. */
  raised: (kind: AlertKind) => void = () => {};

  readonly #view: View;
  readonly #sim: SimClient;
  readonly #player: Player;
  readonly #battle: Battle;
  readonly #lookout = new Lookout(PLAYER);
  readonly #calls = new Calls();
  readonly #lines = new AlertLines((alert) => this.#go(alert));
  /** What was looked at last. Some of it arrives a little after the units. */
  #seen: readonly unknown[] = [];

  /** The lines go into `page`. */
  constructor(view: View, sim: SimClient, player: Player, battle: Battle, page: HTMLElement) {
    [this.#view, this.#sim, this.#player, this.#battle] = [view, sim, player, battle];
    page.append(this.#lines.element);
    addEventListener("keydown", (event) => {
      if (event.repeat || keys.wish(event) !== "alert") return;
      const { next } = this.log;
      if (next) this.#go(next);
      else player.refused();
    });
  }

  /** Says something that is about no place, where the alerts are. */
  say(words: string): void {
    this.#lines.say(words);
  }

  /** Tells the player, unless that only adds to what was told already. */
  tell(...news: readonly News[]): void {
    const raised = news.filter((some) => this.log.add(some));
    const heard = this.#calls.next(raised.map(({ kind }) => kind));
    if (heard) this.raised(heard);
  }

  /** For a new battle. */
  clear(): void {
    this.log.clear();
    this.#lookout.clear();
    this.#seen = [];
  }

  /** Call once per drawn frame, with the real time that has passed. */
  frame(seconds: number): void {
    if (this.#battle.over) this.log.clear();
    // Whoever only watches has nothing in danger.
    else if (this.#battle.begun && !this.#sim.watched) this.#look();
    const { units } = this.#player.roster;
    const structures = this.#player.structures.all;
    for (const alert of this.log.shown) {
      const { structure } = alert;
      if (structure === undefined || alert.kind !== "bunker") continue;
      alert.percent = structures.find(({ id }) => id === structure)?.health ?? alert.percent;
    }
    this.log.pass(
      seconds,
      this.#sim.pace.paused,
      (x, z) => this.#view.sees(x, z),
      (unit) => units.get(unit),
    );
    this.#calls.pass(seconds);
    const { info } = this.#sim;
    if (info) this.#lines.update(seconds, this.log.shown, this.log.next, info);
  }

  #look(): void {
    const { newest } = this.#sim.playback;
    const { finished, roster, structures, works } = this.#player;
    if (!newest) return;
    const now = [newest, structures.all, this.#battle.taken];
    if (finished.length === 0 && now.every((part, i) => part === this.#seen[i])) return;
    this.#seen = now;
    const { tick } = newest;
    const kinds = this.#sim.info?.unit_kinds ?? [];
    const news = this.#lookout.look(
      tick,
      {
        units: roster.units.values(),
        structures: structures.all,
        taken: this.#battle.taken ? this.#view.commands.post : undefined,
        through: works.through(roster.units.values(), tick),
        // All of a side that learns together are told in one line.
        highest: learnsTogether(this.#sim.info) ? Infinity : (this.#sim.info?.levels.length ?? 0),
        turns: which(kinds, ({ used_up }) => used_up),
      },
      (x, z) => this.#view.sees(x, z),
    );
    for (const some of news) this.tell(some);
  }

  #go(alert: Alert): void {
    this.log.visit(alert);
    this.#view.rig.glide(alert.x, alert.z);
  }
}
