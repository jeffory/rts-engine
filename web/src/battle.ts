/** Starts battles, says how they stand, and shows how they ended. */

import { GAME_DATA, scenarioText } from "./content.ts";
import { PLAYER, type Player } from "./player.ts";
import type { View } from "./render/view.ts";
import { make, show, write } from "./sight/dom.ts";
import { EndPanel } from "./sight/end.ts";
import { PostMark } from "./sight/post.ts";
import { TimeScale } from "./sight/time-scale.ts";
import { decodeBattle } from "./sim/battle.ts";
import type { SimClient } from "./sim/client.ts";
import { listed } from "./words.ts";

const REFRESH_MS = 200;
/** How long it says who has just joined us. */
const NOTICE_MS = 9_000;

/** Units of a player that were not there before, counted by kind. */
export function newcomers(
  known: ReadonlySet<number>,
  members: readonly { unit: number; owner: number; kind: number }[],
  player: number,
): { kind: number; count: number }[] {
  const fresh = new Map<number, number>();
  for (const { unit, owner, kind } of members) {
    if (owner === player && !known.has(unit)) fresh.set(unit, kind);
  }
  const counts = new Map<number, number>();
  for (const kind of fresh.values()) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].map(([kind, count]) => ({ kind, count }));
}

export class Battle {
  /** Told when a wave comes and how the battle ends. */
  happened: (what: "wave" | "won" | "lost") => void = () => {};

  readonly #view: View;
  readonly #sim: SimClient;
  readonly #player: Player;
  readonly #post = new PostMark();
  readonly #time = new TimeScale();
  readonly #notice = make("p", "notice");
  readonly #banner = make("section", "", this.#post.element, this.#time.element, this.#notice);
  readonly #end = new EndPanel(() => this.again());
  #name = "";
  /** Counts battles, so that late answers about the last one are ignored. */
  #run = 0;
  /** The battle that the simulation has. Until it has loaded, that is still the last one. */
  #loaded = 0;
  #next = 0;
  #over = false;
  #ours: Set<number> | undefined;
  #noticeUntil = 0;
  /** How many waves were still to come. */
  #coming: number | undefined;

  /** The part of the page that says how it stands goes into `page`. */
  constructor(view: View, sim: SimClient, player: Player, page: HTMLElement) {
    [this.#view, this.#sim, this.#player] = [view, sim, player];
    this.#banner.id = "battle";
    this.#notice.setAttribute("role", "status");
    page.append(this.#banner);
    document.body.append(this.#end.element);
    this.#clear();
  }

  /** The same battle once more, but not the same luck. A pause ends with the last one. */
  again(): void {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
    void this.start(this.#name, BigInt(seed));
    void this.#sim.setPace({ paused: false });
  }

  /** Without a seed it is the scenario's own. */
  async start(name: string, seed?: bigint): Promise<void> {
    const run = ++this.#run;
    this.#name = name;
    this.#clear();
    const { hold, map_size_m } = await this.#sim.load(GAME_DATA, await scenarioText(name), seed);
    this.#loaded = run;
    this.#view.setMap(map_size_m);
    this.#player.reset();
    const post = hold && {
      x: hold.at_cm[0] / 100,
      z: hold.at_cm[1] / 100,
      radius: hold.radius_cm / 100,
    };
    this.#view.commands.post = post ?? undefined;
    if (post) this.#view.rig.jump({ x: post.x, z: post.z, distance: 74 });
  }

  /** Call once per drawn frame. */
  frame(now: number): void {
    if (this.#loaded !== this.#run || this.#over) return;
    if (now < this.#next || !this.#sim.info?.hold) return;
    this.#next = now + REFRESH_MS;
    this.#greet(now);
    void this.#refresh(this.#run);
  }

  async #refresh(run: number): Promise<void> {
    const status = decodeBattle(await this.#sim.call("query", "battle"));
    if (run !== this.#run || !status || this.#over) return;
    if (status.outcome) {
      this.#over = true;
      const report = await this.#sim.call("report");
      if (run !== this.#run) return;
      this.#end.show(status.outcome, status.overrun >= 100, report);
      show(this.#banner, false);
      this.#view.commands.alarm = false;
      this.happened(status.outcome);
      return;
    }
    if (status.coming < (this.#coming ?? 0)) this.happened("wave");
    this.#coming = status.coming;
    const { info } = this.#sim;
    this.#post.update(status, info?.hold?.seconds ?? 0, info?.briefing ?? "");
    this.#time.update(status, info?.unit_kinds ?? []);
    show(this.#banner, true);
    this.#view.commands.alarm = status.overrun > 0;
  }

  /** Says who has just arrived to help. */
  #greet(now: number): void {
    const { newest } = this.#sim.playback;
    if (!newest) return;
    const members = Array.from({ length: newest.count }, (_, i) => ({
      unit: newest.unitIds[i] ?? 0,
      owner: newest.ownerOf(i),
      kind: newest.kindOf(i),
    }));
    const fresh = this.#ours ? newcomers(this.#ours, members, PLAYER) : [];
    this.#ours ??= new Set();
    for (const { unit, owner } of members) if (owner === PLAYER) this.#ours.add(unit);
    if (fresh.length > 0) {
      this.#noticeUntil = now + NOTICE_MS;
      const who = listed(fresh, this.#sim.info?.unit_kinds ?? []);
      write(this.#notice, `Reinforcements have arrived: ${who}`);
    }
    show(this.#notice, now < this.#noticeUntil);
  }

  #clear(): void {
    this.#over = false;
    this.#coming = undefined;
    this.#ours = undefined;
    this.#noticeUntil = 0;
    this.#banner.hidden = this.#notice.hidden = true;
    this.#time.reset();
    this.#end.hide();
    this.#view.commands.alarm = false;
  }
}
