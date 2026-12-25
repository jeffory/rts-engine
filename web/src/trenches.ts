/** Everything the page does about trenches: the tool, and plans already made. */

import { type Point, TrenchTool } from "./input/trench-tool.ts";
import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import type { Action } from "./sim/module.ts";
import { decodeTrenches, type Trench } from "./sim/trenches.ts";

const centimetres = ([x, z]: Point): [number, number] => [Math.round(x * 100), Math.round(z * 100)];

export class Trenches {
  readonly tool: TrenchTool;
  readonly #view: View;
  readonly #sim: SimClient;
  readonly #player: number;
  #plans: Trench[] = [];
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
      trenchNear: (x, z, reach) => view.ground.trenchNear(x, z, reach),
      onPage: (x, z) => view.onPage(x, z),
      preview: async (line) => {
        const line_cm = line.map(centimetres);
        const answer = await sim.call("query", { trench_preview: { line_cm } });
        return decodeTrenches(answer)[0]?.sections ?? [];
      },
      dig: (line, queue) => {
        const line_cm = line.map(centimetres);
        order((units) => ({ dig: { units, line_cm, queue } }));
      },
      changed: () => this.#draw(),
    });
  }

  /** Our unfinished trench at a point on the ground. */
  planAt(x: number, z: number): number | undefined {
    const near = (plan: Trench) =>
      plan.sections.some((s) => s.state === "open" && Math.hypot(s.x - x, s.z - z) < 1.8);
    return this.#plans.find(near)?.id;
  }

  /** For a new battle. */
  reset(): void {
    this.#battle++;
    this.#known = -1;
    this.#plans = [];
    this.tool.stop();
  }

  get plans(): readonly Trench[] {
    return this.#plans;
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
      this.#plans = all.filter(({ owner }) => owner === this.#player);
      this.#draw();
    } finally {
      this.#asking = false;
    }
  }

  #draw(): void {
    const planned = this.#plans.flatMap(({ sections }) => sections);
    this.#view.trenches.show(planned, this.tool?.sections ?? []);
  }
}
