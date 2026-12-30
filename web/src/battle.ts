/** Starts battles, says how they stand, and shows how they ended. */

import { GAME_DATA, scenarioText } from "./content.ts";
import type { Names } from "./match/report.ts";
import { WATCHED_FROM } from "./pages/battles.ts";
import { playedOn } from "./pages/opponent.ts";
import { PLAYER, type Player } from "./player.ts";
import type { View } from "./render/view.ts";
import { make, show } from "./sight/dom.ts";
import { EndPanel } from "./sight/end.ts";
import { PostMark } from "./sight/post.ts";
import { TimeScale } from "./sight/time-scale.ts";
import { decodeBattle } from "./sim/battle.ts";
import type { SimClient } from "./sim/client.ts";
import type { Report } from "./sim/module.ts";

const REFRESH_MS = 200;
/**
 * So long the end of the fight can be seen before the card lies over it.
 * Neither a pause counts nor a main building that still comes down.
 */
const LAST_LOOK_MS = 2000;

export const anySeed = (): bigint => BigInt(crypto.getRandomValues(new Uint32Array(1))[0] ?? 0);

export class Battle {
  /** Told when a wave comes and how the battle ends. */
  happened: (what: "wave" | "won" | "lost") => void = () => {};
  /** Told as soon as another battle has begun. */
  began: () => void = () => {};
  /** Told when the player has seen how it ended, and does not want it again. */
  left: () => void = () => {};
  /** While it only stands behind the start screen. */
  waits = false;

  readonly #view: View;
  readonly #sim: SimClient;
  readonly #player: Player;
  readonly #post = new PostMark();
  readonly #time = new TimeScale();
  readonly #banner = make("section", "", this.#post.element, this.#time.element);
  readonly #end = new EndPanel({ again: () => void this.again(), leave: () => this.left() });
  #name = "";
  /** Counts battles, so that late answers about the last one are ignored. */
  #run = 0;
  /** The battle that the simulation has. Until it has loaded, that is still the last one. */
  #loaded = 0;
  #next = 0;
  /** The card with the end, and how long it still waits. */
  #card: { show: () => void; left_ms: number } | undefined;
  #before = 0;
  #over = false;
  #taken = false;
  /** How many waves were still to come. */
  #coming: number | undefined;

  /** The part of the page that says how it stands goes into `page`. */
  constructor(view: View, sim: SimClient, player: Player, page: HTMLElement) {
    [this.#view, this.#sim, this.#player] = [view, sim, player];
    this.#banner.id = "battle";
    page.append(this.#banner);
    document.body.append(this.#end.element);
    this.#clear();
  }

  /** How the computer plays a match, if not as usual. */
  level: string | undefined;
  /** Whether it plays the side of the player as well, who only watches the match then. */
  watches = false;

  /** Whether it has begun. Until then the units may be those of the next one already. */
  get begun(): boolean {
    return this.#loaded === this.#run;
  }

  /** Whether there is one that can still be won or lost. */
  get goesOn(): boolean {
    return this.begun && !this.#over && !this.waits;
  }

  /** Of its scenario. */
  get name(): string {
    return this.#name;
  }

  /** Whether it is won or lost. */
  get over(): boolean {
    return this.#over;
  }

  /** Whether the enemy has the post to themselves. */
  get taken(): boolean {
    return this.#taken;
  }

  /** The same battle once more, but not the same luck. A pause ends with the last one. */
  async again(): Promise<void> {
    const started = this.start(this.#name, anySeed());
    const run = this.#run;
    await started;
    // Earlier, and the last battle would go on for a moment.
    if (run === this.#run) await this.#sim.setPace({ paused: false });
  }

  /** Without a seed it is the scenario's own. Only tests turn the fog off. */
  async start(name: string, seed?: bigint, fog = true): Promise<void> {
    const run = ++this.#run;
    this.#name = name;
    this.#clear();
    const text = playedOn(await scenarioText(name, fog), this.level, this.watches);
    const { hold, map_size_m } = await this.#sim.load(GAME_DATA, text, seed);
    this.#loaded = run;
    this.#view.setMap(map_size_m);
    this.#player.reset();
    const post = hold && {
      x: hold.at_cm[0] / 100,
      z: hold.at_cm[1] / 100,
      radius: hold.radius_cm / 100,
      ours: this.#holds,
    };
    this.#view.commands.post = post ?? undefined;
    if (post) this.#view.rig.jump({ ...(this.#holds ? post : this.#army()), distance: 74 });
    const ours = this.#sim.info?.skirmish?.sides.find(({ player }) => player === PLAYER);
    if (this.#sim.watched) this.#view.rig.jump(WATCHED_FROM);
    else if (ours) {
      const [x, z] = ours.base_cm;
      // The enemy is at the top of the screen.
      const heading = z / 100 > map_size_m / 2 ? 0 : 180;
      this.#view.rig.jump({ x: x / 100, z: z / 100, distance: 80, heading });
    }
    this.began();
  }

  /** Whether it is the player who holds the post, and not the enemy. */
  get #holds(): boolean {
    return this.#sim.info?.hold?.player === PLAYER;
  }

  /** The middle of everybody whom the player has. */
  #army(): { x: number; z: number } {
    const now = this.#sim.playback.newest;
    const [all, sum] = [Array.from({ length: now?.count ?? 0 }, (_, i) => i), { x: 0, z: 0 }];
    const own = all.filter((i) => now?.ownerOf(i) === PLAYER);
    for (const i of own) {
      sum.x += (now?.xOf(i) ?? 0) / own.length;
      sum.z += (now?.zOf(i) ?? 0) / own.length;
    }
    return sum;
  }

  /** What kind of building each side lives by, and what the points are called. */
  get #names(): Names {
    const { skirmish, structures = [] } = this.#sim.info ?? {};
    const main = (ours: boolean) => {
      const side = skirmish?.sides.find(({ player }) => (player === PLAYER) === ours);
      return structures[side?.main ?? -1]?.name ?? "base";
    };
    const points = skirmish?.points.map(({ name }) => name) ?? [];
    return { ours: main(true), theirs: main(false), points };
  }

  /** Call once per drawn frame. */
  frame(now: number): void {
    const passed = now - this.#before;
    this.#before = now;
    if (
      this.#card &&
      !this.#sim.pace.paused &&
      !this.#view.falls([this.#names.ours, this.#names.theirs])
    ) {
      this.#card.left_ms -= passed;
      if (this.#card.left_ms <= 0) this.#showCard();
    }
    if (!this.begun || this.#over) return;
    const outcome = this.#sim.playback.newest?.ledger?.outcome;
    if (outcome) {
      const names = this.#names;
      if (this.#sim.watched) {
        // Nobody who watches has lost.
        void this.#finish("won", (report) => this.#end.showWatched(report, names));
        return;
      }
      void this.#finish(outcome, (report) => this.#end.showMatch(outcome, report, names));
      return;
    }
    if (now < this.#next || !this.#sim.info?.hold) return;
    this.#next = now + REFRESH_MS;
    void this.#refresh(this.#run);
  }

  async #refresh(run: number): Promise<void> {
    const status = decodeBattle(await this.#sim.call("query", "battle"));
    if (run !== this.#run || !status || this.#over) return;
    // The simulation says it from the side of whoever holds the post.
    const holds = this.#holds;
    const [won, lost] = holds ? (["won", "lost"] as const) : (["lost", "won"] as const);
    if (status.outcome) {
      const outcome = status.outcome === "won" ? won : lost;
      const overrun = status.overrun >= 100;
      await this.#finish(outcome, (report) => this.#end.show(outcome, overrun, report, holds));
      return;
    }
    if (status.coming < (this.#coming ?? 0)) this.happened("wave");
    this.#coming = status.coming;
    this.#taken = holds && status.post === "taken";
    const { info } = this.#sim;
    this.#post.update(status, info?.hold?.seconds ?? 0, info?.briefing ?? "", holds);
    show(this.#time.element, holds);
    this.#time.update(status, info?.unit_kinds ?? []);
    show(this.#banner, true);
    this.#view.commands.alarm = holds && status.overrun > 0;
  }

  /** `card` shows it, once the last of it could be seen. */
  async #finish(outcome: "won" | "lost", card: (report: Report) => void): Promise<void> {
    const run = this.#run;
    this.#over = true;
    show(this.#banner, false);
    this.#view.commands.alarm = false;
    const report = await this.#sim.call("report");
    if (run !== this.#run) return;
    this.#card = {
      show: () => {
        card(report);
        this.happened(outcome);
      },
      left_ms: LAST_LOOK_MS,
    };
    // Nothing moves any more, so there is nothing to wait for.
    if (this.#sim.pace.paused) this.#showCard();
  }

  #showCard(): void {
    this.#card?.show();
    this.#card = undefined;
  }

  #clear(): void {
    this.#over = this.#taken = false;
    this.#card = undefined;
    this.#coming = undefined;
    this.#banner.hidden = true;
    this.#time.reset();
    this.#end.hide();
    this.#view.commands.alarm = false;
  }
}
