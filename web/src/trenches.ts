/** Everything the page does about trenches: the tool, and plans already made. */

import type { Point } from "./input/chain.ts";
import { TrenchTool } from "./input/trench-tool.ts";
import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import type { Action } from "./sim/module.ts";
import { decodeTrenches, nearestOn, type Trench, toDigBy, trenchAt } from "./sim/trenches.ts";

const centimetres = ([x, z]: Point): [number, number] => [Math.round(x * 100), Math.round(z * 100)];

export class Trenches {
  readonly tool: TrenchTool;
  readonly #view: View;
  readonly #sim: SimClient;
  readonly #player: number;
  #plans: readonly Trench[] = [];
  /** Finished once, by whomever, and damaged now. */
  #damaged: readonly Trench[] = [];
  #pointedAt: number | undefined;
  /** `trenchChanges` of the snapshot the plans were last asked for. */
  #known = -1;
  #asking = false;
  /** Goes up with every new battle, so that late answers are not taken for it. */
  #battle = 0;

  constructor(
    view: View,
    sim: SimClient,
    surface: HTMLElement,
    player: number,
    order: (action: (units: number[]) => Action) => void,
  ) {
    this.#view = view;
    this.#sim = sim;
    this.#player = player;
    this.tool = new TrenchTool(surface, {
      groundAt: (x, y) => view.groundAt(x, y),
      trenchNear: (x, z, reach) => this.#near(x, z, reach),
      onPage: (x, z) => view.onPage(x, z),
      preview: async (line) => {
        const line_cm = line.map(centimetres);
        const answer = await sim.call("query", { trench_preview: { player, line_cm } });
        return decodeTrenches(answer)[0]?.sections ?? [];
      },
      kinds: () => sim.info?.unit_kinds ?? [],
      dig: (line, queue) => {
        const line_cm = line.map(centimetres);
        order((units) => ({ dig: { units, line_cm, queue } }));
      },
      changed: () => this.#draw(),
    });
  }

  /** The nearest point in a trench, or where there is something to dig. */
  #near(x: number, z: number, reach: number): Point | undefined {
    const planned = [...this.#plans, ...this.#damaged].flatMap(({ sections }) => sections);
    const both = [this.#view.ground.trenchNear(x, z, reach), nearestOn(planned, x, z, reach)];
    const far = ([a, b]: Point) => Math.hypot(a - x, b - z);
    return both.filter((at) => at !== undefined).sort((a, b) => far(a) - far(b))[0];
  }

  /** Our unfinished trench at a point on the ground. */
  planAt(x: number, z: number): Trench | undefined {
    return trenchAt(this.#plans, x, z);
  }

  /** The same, or else a damaged one. */
  workAt(x: number, z: number): Trench | undefined {
    return this.planAt(x, z) ?? trenchAt(this.#damaged, x, z);
  }

  /** For a new battle. */
  reset(): void {
    this.#battle++;
    this.#known = -1;
    this.#plans = [];
    this.#damaged = [];
    this.tool.stop();
  }

  /** Our unfinished ones. */
  get plans(): readonly Trench[] {
    return this.#plans;
  }

  /** The same, and what is damaged of our finished ones. */
  get toDig(): readonly Trench[] {
    return toDigBy([...this.#plans, ...this.#damaged], this.#player);
  }

  /** The one that a click would send the selected units to. */
  set pointedAt(trench: number | undefined) {
    if (trench === this.#pointedAt) return;
    this.#pointedAt = trench;
    this.#draw();
  }

  /** Call once per drawn frame. */
  frame(): void {
    this.tool.frame();
    const changes = this.#sim.playback.newest?.trenchChanges ?? 0;
    if (changes === this.#known || this.#asking) return;
    this.#known = changes;
    void this.#refresh();
  }

  async #refresh(): Promise<void> {
    this.#asking = true;
    const battle = this.#battle;
    try {
      const all = decodeTrenches(await this.#sim.call("query", "trenches"));
      if (battle !== this.#battle) return;
      this.#plans = all.filter(({ owner, finished }) => !finished && owner === this.#player);
      this.#damaged = all.filter(({ finished }) => finished);
      this.#draw();
    } finally {
      this.#asking = false;
    }
  }

  #draw(): void {
    // Damage is only outlined where a click would have it mended.
    const damaged = this.#damaged.filter(({ id }) => id === this.#pointedAt);
    this.#view.trenches.show([...this.#plans, ...damaged], this.#pointedAt, this.tool.preview);
  }
}
