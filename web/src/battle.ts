/** Starts battles, says how they stand, and shows how they ended. */

import { GAME_DATA, scenarioText } from "./content.ts";
import { label } from "./hud.ts";
import { PLAYER, type Player } from "./player.ts";
import type { View } from "./render/view.ts";
import { type BattleStatus, decodeBattle } from "./sim/battle.ts";
import type { SimClient } from "./sim/client.ts";
import type { Report, UnitKind } from "./sim/module.ts";

const REFRESH_MS = 200;
/** How long it says who has just joined us. */
const NOTICE_MS = 9_000;

type Named = Pick<UnitKind, "name">;
type Units = { kind: number; count: number }[];

/** "2 rifle squads, 1 heavy vehicle" */
function list(units: Units, kinds: readonly Named[]): string {
  return units
    .map(({ kind, count }) => `${count} ${label(kinds[kind]?.name ?? "?", count).toLowerCase()}`)
    .join(", ");
}

export function describeBattle(
  { waves, coming, seconds, units }: BattleStatus,
  kinds: readonly Named[],
): { title: string; detail: string } {
  if (coming === 0) return { title: "No more waves", detail: "Destroy everyone who is left" };
  const number = waves - coming + 1;
  const name =
    coming === 1 ? "Last wave" : number === 1 ? "First wave" : `Wave ${number} of ${waves}`;
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return { title: `${name} in ${time}`, detail: list(units, kinds) };
}

/** Units of a player that were not there before, counted by kind. */
export function newcomers(
  known: ReadonlySet<number>,
  members: readonly { unit: number; owner: number; kind: number }[],
  player: number,
): Units {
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
  readonly #banner = document.createElement("section");
  readonly #title = document.createElement("strong");
  readonly #detail = document.createElement("span");
  readonly #briefing = document.createElement("span");
  readonly #alarm = document.createElement("div");
  readonly #lost = document.createElement("meter");
  readonly #notice = document.createElement("p");
  readonly #end = document.createElement("section");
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

  constructor(view: View, sim: SimClient, player: Player) {
    [this.#view, this.#sim, this.#player] = [view, sim, player];
    this.#banner.id = "battle";
    this.#briefing.className = "briefing";
    this.#alarm.append("The enemy is taking the post", this.#lost);
    Object.assign(this.#lost, { min: 0, max: 100 });
    this.#notice.setAttribute("role", "status");
    this.#banner.append(this.#briefing, this.#title, this.#detail, this.#alarm, this.#notice);
    this.#end.id = "outcome";
    this.#end.setAttribute("role", "dialog");
    this.#end.setAttribute("aria-labelledby", "outcome-title");
    document.body.append(this.#banner, this.#end);
    this.#clear();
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
      if (run === this.#run) this.#finish(status.outcome, status.overrun >= 100, report);
      return;
    }
    if (status.coming < (this.#coming ?? 0)) this.happened("wave");
    this.#coming = status.coming;
    const { title, detail } = describeBattle(status, this.#sim.info?.unit_kinds ?? []);
    this.#banner.hidden = false;
    this.#title.textContent = title;
    this.#detail.textContent = detail;
    this.#briefing.textContent = this.#sim.info?.briefing ?? "";
    // Until they know what it is about.
    this.#briefing.hidden = status.coming < status.waves;
    this.#alarm.hidden = status.overrun === 0;
    this.#lost.value = status.overrun;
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
      const who = list(fresh, this.#sim.info?.unit_kinds ?? []);
      this.#notice.textContent = `Reinforcements have arrived: ${who}`;
    }
    this.#notice.hidden = now >= this.#noticeUntil;
  }

  #finish(outcome: "won" | "lost", overrun: boolean, { players, tick }: Report): void {
    const title = document.createElement("h1");
    title.id = "outcome-title";
    title.textContent = outcome === "won" ? "You held the post" : "You lost the post";
    const how = document.createElement("p");
    how.textContent = {
      won: "The last wave is beaten.",
      lost: overrun ? "The enemy took it." : "None of your soldiers are left.",
    }[outcome];
    const minutes = Math.round(tick / 20 / 60);
    const losses = document.createElement("dl");
    for (const { player, lost, started } of players) {
      const [who, count] = [document.createElement("dt"), document.createElement("dd")];
      who.textContent = player === PLAYER ? "Your losses" : "Enemy losses";
      count.textContent = `${lost} of ${started}`;
      losses.append(who, count);
    }
    const [when, length] = [document.createElement("dt"), document.createElement("dd")];
    when.textContent = "Length";
    length.textContent = minutes === 1 ? "1 minute" : `${minutes} minutes`;
    losses.append(when, length);
    const again = document.createElement("button");
    again.type = "button";
    again.textContent = "Fight again";
    again.addEventListener("click", () => {
      const seed = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
      void this.start(this.#name, BigInt(seed));
    });
    this.#end.className = outcome;
    this.#end.replaceChildren(title, how, losses, again);
    this.#end.hidden = false;
    this.#banner.hidden = true;
    this.#view.commands.alarm = false;
    this.happened(outcome);
  }

  #clear(): void {
    this.#over = false;
    this.#coming = undefined;
    this.#ours = undefined;
    this.#noticeUntil = 0;
    for (const part of [this.#banner, this.#alarm, this.#notice, this.#end]) part.hidden = true;
    this.#view.commands.alarm = false;
  }
}
