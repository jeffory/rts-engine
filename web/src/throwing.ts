/** Choosing where units throw something, and how long each has to wait for the next. */

import { centimetres } from "./cover-preview.ts";
import { ThrowTool } from "./input/throw-tool.ts";
import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import type { Action } from "./sim/module.ts";
import { ownerIn, type Snapshot } from "./sim/snapshot.ts";
import { decodePlan, decodeWaits, type Load, type Wait } from "./sim/throws.ts";

/** How often the page asks how long units still have to wait. */
const WAITS_MS = 250;

interface Place {
  x: number;
  z: number;
}

export class Throwing {
  readonly what: Load;
  readonly tool: ThrowTool;
  /** Those of the units who have any. */
  waits: readonly Wait[] = [];

  /** Those of the selected units who have any, whether they have to wait or not. */
  readonly units: () => number[];
  readonly #sim: SimClient;
  #nextWaits = 0;
  /** Those about whom that was asked last. */
  #about = "";

  constructor(
    what: Load,
    view: View,
    sim: SimClient,
    surface: HTMLElement,
    player: number,
    units: () => number[],
    order: (action: Action) => void,
    refused: () => void,
  ) {
    [this.what, this.#sim, this.units] = [what, sim, units];
    this.tool = new ThrowTool(surface, {
      turns: what === "smoke",
      groundAt: (x, y) => view.groundAt(x, y),
      groundPast: ({ x, z }, pageX, pageY) =>
        view.groundAt(pageX, pageY) ?? view.levelAt(pageX, pageY, view.heightAt(x, z)),
      onPage: (x, z) => view.onPage(x, z),
      units,
      plan: async (units, { at, towards }, queue) => {
        const way = towards && { towards_cm: centimetres(towards) };
        const about = { what, player, units, at_cm: centimetres(at), queue, ...way };
        return decodePlan(await sim.call("query", { throw_at: about }));
      },
      throwAt: (units, { at, towards }, queue) => {
        const how = { units, at_cm: centimetres(at), queue };
        const way = towards && { towards_cm: centimetres(towards) };
        order(what === "grenade" ? { grenade: how } : { smoke: { ...how, ...way } });
        // The button is to say so at once.
        this.#nextWaits = 0;
      },
      refused,
    });
  }

  /** For a new battle. */
  reset(): void {
    this.waits = [];
    this.tool.stop();
  }

  /** Call once per drawn frame. */
  frame(now: number): void {
    this.tool.frame(now);
    const about = this.units().join();
    if (now < this.#nextWaits && about === this.#about) return;
    if (about !== this.#about) this.waits = [];
    this.#nextWaits = now + WAITS_MS;
    this.#about = about;
    if (about) void this.#askWaits(about);
  }

  async #askWaits(about: string): Promise<void> {
    const question = { what: this.what, units: this.units() };
    const answer = await this.#sim.call("query", { throw_waits: question });
    if (about === this.#about) this.waits = decodeWaits(answer);
  }
}

/** One place for every unit of others that is seen, or was. Looked up once for each snapshot. */
export class Enemies {
  readonly #player: number;
  #found: { of: Snapshot | undefined; places: readonly Place[] } = { of: undefined, places: [] };

  constructor(player: number) {
    this.#player = player;
  }

  in(newest: Snapshot | undefined): readonly Place[] {
    if (newest && newest !== this.#found.of) {
      this.#found = { of: newest, places: this.#find(newest) };
    }
    return this.#found.places;
  }

  #find(newest: Snapshot): Place[] {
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
