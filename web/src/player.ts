/** Turns what the player does into commands, and keeps the picture up to date. */

import { Hud } from "./hud.ts";
import { CommandInput } from "./input/command-input.ts";
import { Selection } from "./input/selection.ts";
import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import type { Action } from "./sim/module.ts";
import { decodeRoutes } from "./sim/routes.ts";
import type { Snapshot } from "./sim/snapshot.ts";
import { Trenches } from "./trenches.ts";

export const PLAYER = 0;

/** How often routes are asked for while something is selected. */
const ROUTES_MS = 120;

export class Player {
  readonly selection = new Selection();
  /** Shows where everybody is going, not just the selected units. */
  showAllRoutes = false;
  /** Set by a tool of the developer panel that wants the left button. */
  claimed: () => boolean = () => false;
  readonly trenches: Trenches;

  readonly #view: View;
  readonly #sim: SimClient;
  readonly #hud = new Hud(this.selection, () => this.#planTrench());
  #nextRoutes = 0;
  #asking = false;
  #checked: Snapshot | undefined;
  /** The selection the panel shows. */
  #listed = -1;

  constructor(view: View, sim: SimClient, surface: HTMLElement) {
    this.#view = view;
    this.#sim = sim;
    this.trenches = new Trenches(view, sim, surface, PLAYER, (action) => {
      this.#order(action(this.selection.units));
    });
    const { tool } = this.trenches;
    new CommandInput(
      surface,
      this.selection,
      {
        bodies: () => view.bodies(sim.playback.frame),
        groundAt: (x, y) => view.groundAt(x, y),
        move: (units, at, queue) => {
          view.commands.ping(at.x, at.z);
          const to_cm: [number, number] = [Math.round(at.x * 100), Math.round(at.z * 100)];
          const trench = this.trenches.planAt(at.x, at.z);
          const digs = trench === undefined ? new Set<number>() : this.#diggers();
          const others = units.filter((unit) => !digs.has(unit));
          if (others.length > 0) this.#order({ move: { units: others, to_cm, queue } });
          if (trench !== undefined && digs.size > 0) {
            this.#order({ resume_digging: { units: [...digs], trench, queue } });
          }
        },
        stop: (units) => this.#order({ stop: { units } }),
        centre: (units) => this.#centre(units),
        claimed: () => this.claimed(),
        planTrench: () => this.#planTrench(),
        confirm: (queue) => tool.confirm(queue),
        cancel: () => {
          const { active } = tool;
          if (active) tool.stop();
          return active;
        },
        abandon: (x, y) => {
          const at = view.groundAt(x, y);
          const trench = at && this.trenches.planAt(at.x, at.z);
          if (trench !== undefined) this.#order({ abandon_trench: { trench } });
        },
      },
      PLAYER,
    );
  }

  /** Call once per drawn frame. */
  frame(now: number): void {
    const { newest } = this.#sim.playback;
    if (newest && newest !== this.#checked) {
      this.#checked = newest;
      this.selection.keep(new Set(newest.unitIds));
    }
    if (this.selection.version !== this.#listed) {
      this.#listed = this.selection.version;
      this.#hud.update(newest, this.#sim.info?.unit_kinds ?? []);
      if (this.#diggers().size === 0) this.trenches.tool.stop();
    }
    this.trenches.frame();
    if (now >= this.#nextRoutes && !this.#asking) {
      this.#nextRoutes = now + ROUTES_MS;
      void this.#showRoutes();
    }
  }

  #planTrench(): void {
    if (this.#diggers().size > 0) this.trenches.tool.start();
  }

  /** Selected units that can dig. */
  #diggers(): Set<number> {
    const { newest } = this.#sim.playback;
    const kinds = this.#sim.info?.unit_kinds ?? [];
    const digs = (i: number) => kinds[newest?.kindOf(i) ?? -1]?.digs ?? false;
    const units = Array.from(newest?.unitIds ?? []);
    return new Set(units.filter((unit, i) => this.selection.has(unit) && digs(i)));
  }

  #order(action: Action): void {
    void this.#sim.call("command", { player: PLAYER, action });
    this.#nextRoutes = 0;
  }

  async #showRoutes(): Promise<void> {
    const { newest } = this.#sim.playback;
    const all = this.showAllRoutes;
    // Read before waiting: the snapshot goes back to the worker once it is old.
    const owners = new Map<number, number>();
    if (all)
      newest?.unitIds.forEach((unit, i) => {
        owners.set(unit, newest.ownerOf(i));
      });
    const units = all ? [...owners.keys()] : this.selection.units;
    if (units.length === 0) {
      this.#view.commands.showRoutes([]);
      return;
    }
    this.#asking = true;
    try {
      const routes = decodeRoutes(await this.#sim.call("query", { routes: { units } }));
      this.#view.commands.showRoutes(routes, all ? (unit) => owners.get(unit) ?? 0 : undefined);
    } finally {
      this.#asking = false;
    }
  }

  #centre(units: readonly number[]): void {
    const { frame } = this.#sim.playback;
    let [x, z, count] = [0, 0, 0];
    for (let i = 0; i < frame.count; i++) {
      if (!units.includes(frame.unitIds[i] ?? -1)) continue;
      x += frame.x[i] ?? 0;
      z += frame.z[i] ?? 0;
      count++;
    }
    if (count > 0) this.#view.rig.glide(x / count, z / count);
  }
}
