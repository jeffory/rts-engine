/**
 * `window.rts`, in development builds only. Browser tests and anyone at the
 * console use it. It goes through the same commands as normal play.
 */

import { scenarioNames, scenarioText, UNIT_DATA } from "./content.ts";
import type { CameraPose, View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import type { Action } from "./sim/module.ts";

export function createDebugApi(sim: SimClient, view: View) {
  /** Resolves once the newest snapshot is on screen. */
  async function rendered(): Promise<void> {
    do await new Promise((done) => requestAnimationFrame(done));
    while (!sim.playback.settled);
    await new Promise((done) => requestAnimationFrame(done));
  }

  return {
    scenarios: scenarioNames,
    async load(name: string, seed?: number | bigint): Promise<void> {
      const info = await sim.load(
        UNIT_DATA,
        await scenarioText(name),
        seed === undefined ? undefined : BigInt(seed),
      );
      view.setMap(info.map_size_m);
    },
    pause: () => sim.setPace({ paused: true }),
    resume: (speed = 1) => sim.setPace({ paused: false, speed }),
    async step(ticks = 1): Promise<number> {
      return sim.call("step", { ticks });
    },
    command: (player: number, action: Action) => sim.call("command", { player, action }),
    camera(pose: Partial<CameraPose>): CameraPose {
      Object.assign(view.camera, pose);
      return { ...view.camera };
    },
    rendered,
    hash: () => sim.call("hash"),
    report: () => sim.call("report"),
    replay: () => sim.call("replay"),
    /** The newest state the page has received. */
    state() {
      const now = sim.playback.newest;
      const entities = Array.from({ length: now?.count ?? 0 }, (_, i) => ({
        id: now?.ids[i],
        unit: now?.unitIds[i],
        kind: sim.info?.unit_kinds[now?.kindOf(i) ?? -1],
        owner: now?.ownerOf(i),
        x: now?.xOf(i),
        z: now?.zOf(i),
      }));
      return { tick: now?.tick ?? 0, tickMs: sim.tickMs, entities };
    },
  };
}

export type DebugApi = ReturnType<typeof createDebugApi>;

declare global {
  interface Window {
    rts?: DebugApi;
  }
}
