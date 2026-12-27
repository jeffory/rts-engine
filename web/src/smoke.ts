/** Everything the page does about smoke: the tool, what there is of it, and who is ready. */

import { centimetres } from "./cover-preview.ts";
import { SmokeTool } from "./input/smoke-tool.ts";
import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import type { Action } from "./sim/module.ts";
import { type Cloud, decodePlan, decodeSmoke, decodeWaits, type Wait } from "./sim/smoke.ts";
import { type BattleEvent, ownerIn, type Snapshot } from "./sim/snapshot.ts";
import { Throws } from "./throws.ts";

/** How often the page asks how long units still have to wait. */
const WAITS_MS = 250;

interface Place {
  x: number;
  z: number;
}

export class Smoke {
  readonly tool: SmokeTool;
  /** Those of the units who can lay smoke. */
  waits: readonly Wait[] = [];
  /** What the player knows of, as the simulation said it last. */
  clouds: readonly Cloud[] = [];

  readonly #view: View;
  readonly #sim: SimClient;
  readonly #player: number;
  readonly #units: () => number[];
  readonly #throws: Throws;
  #asking = false;
  /** The tick that the clouds were last asked for. */
  #known = -1;
  #nextWaits = 0;
  /** Those about whom that was asked last. */
  #about = "";
  /** Where the enemies are in a snapshot. */
  #enemies: { of: Snapshot | undefined; places: readonly Place[] } = { of: undefined, places: [] };
  /** Goes up with every new battle, so that late answers are not taken for it. */
  #battle = 0;

  constructor(
    view: View,
    sim: SimClient,
    surface: HTMLElement,
    player: number,
    units: () => number[],
    order: (action: Action) => void,
    refused: () => void,
  ) {
    [this.#view, this.#sim, this.#player, this.#units] = [view, sim, player, units];
    this.tool = new SmokeTool(surface, {
      groundAt: (x, y) => view.groundAt(x, y),
      groundPast: ({ x, z }, pageX, pageY) =>
        view.groundAt(pageX, pageY) ?? view.levelAt(pageX, pageY, view.heightAt(x, z)),
      onPage: (x, z) => view.onPage(x, z),
      units,
      plan: async (units, { at, towards }, queue) => {
        const way = towards && { towards_cm: centimetres(towards) };
        const about = { player, units, at_cm: centimetres(at), queue, ...way };
        return decodePlan(await sim.call("query", { smoke_at: about }));
      },
      lay: (units, { at, towards }, queue) => {
        const way = towards && { towards_cm: centimetres(towards) };
        order({ smoke: { units, at_cm: centimetres(at), queue, ...way } });
        // The button is to say so at once.
        this.#nextWaits = 0;
      },
      refused,
    });
    this.#throws = new Throws({
      swing: (entity, bearing) => view.units.throw(entity, bearing),
      hurl: (entity, from, to, seconds) => {
        view.hurl(entity, from, to, seconds);
        this.thrown(from.x, from.z);
      },
      pop: ({ x, z }, wide) => {
        view.effects.pop(x, z, wide);
        this.landed(x, z);
      },
    });
  }

  /** Told where it has just left somebody's hand. */
  thrown: (x: number, z: number) => void = () => {};
  /** Told where some has just come down. */
  landed: (x: number, z: number) => void = () => {};

  /** For a new battle. */
  reset(): void {
    this.#battle++;
    this.#known = -1;
    this.waits = this.clouds = [];
    this.#throws.clear();
    this.tool.stop();
  }

  /** Call once per drawn frame. */
  frame(now: number): void {
    this.tool.frame(now);
    const { newest } = this.#sim.playback;
    if (this.tool.plan && newest && newest !== this.#enemies.of) {
      this.#enemies = { of: newest, places: this.#findEnemies(newest) };
    }
    this.#view.smokePlan.show(this.tool.plan, this.#enemies.places);
    const tick = newest?.tick ?? -1;
    if (tick !== this.#known && !this.#asking) {
      this.#known = tick;
      void this.#askClouds(tick);
    }
    const about = this.#units().join();
    if (now < this.#nextWaits && about === this.#about) return;
    if (about !== this.#about) this.waits = [];
    this.#nextWaits = now + WAITS_MS;
    this.#about = about;
    if (about) void this.#askWaits(about);
  }

  /** Shells with smoke that are fired in these seconds of the battle. */
  fired(seconds: number): BattleEvent[] {
    const { frame } = this.#sim.playback;
    return this.#throws.advance(frame, this.#sim.info?.unit_kinds ?? [], seconds);
  }

  async #askClouds(tick: number): Promise<void> {
    this.#asking = true;
    const battle = this.#battle;
    try {
      const clouds = decodeSmoke(await this.#sim.call("query", "smoke"));
      if (battle !== this.#battle) return;
      this.clouds = clouds;
      this.#throws.told(clouds, tick);
      this.#view.smoke.told(clouds, tick);
    } finally {
      this.#asking = false;
    }
  }

  async #askWaits(about: string): Promise<void> {
    const answer = await this.#sim.call("query", { smoke_waits: { units: this.#units() } });
    if (about === this.#about) this.waits = decodeWaits(answer);
  }

  /** One place for every enemy unit that is seen, or was. */
  #findEnemies(newest: Snapshot): Place[] {
    const units = new Map<number, { count: number; sumX: number; sumZ: number }>();
    for (let i = 0; i < newest.count; i++) {
      if (ownerIn(newest.packed[i] ?? 0) === this.#player) continue;
      const unit = newest.unitIds[i] ?? 0;
      const all = units.get(unit) ?? { count: 0, sumX: 0, sumZ: 0 };
      units.set(unit, all);
      all.sumX += newest.xOf(i);
      all.sumZ += newest.zOf(i);
      all.count++;
    }
    const seen = [...units.values()].map(({ count, sumX, sumZ }) => ({
      x: sumX / count,
      z: sumZ / count,
    }));
    return [...seen, ...newest.marks];
  }
}
