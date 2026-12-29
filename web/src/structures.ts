/** Everything the page does about structures: the tool, what stands, and visits. */

import { BuildTool } from "./input/build-tool.ts";
import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import type { Action, StructureKind } from "./sim/module.ts";
import { decodeSite, decodeStructures, type Structure } from "./sim/structures.ts";

/** The models are a little larger than the walls in the data. */
const EASY_M = 0.4;

/** A selected unit, as far as structures are concerned. */
export interface Caller {
  unit: number;
  /** From the structure, in metres. */
  distance: number;
  builds: boolean;
  enters: boolean;
}

/** Which units do what, when they are sent to a structure. */
export interface Visit {
  attack: number[];
  build: number[];
  enter: number[];
  move: number[];
}

/**
 * Works out what a player wants by clicking on a structure. Only one unit fits
 * inside, so the nearest goes in and the others take up position beside it.
 */
export function visit(structure: Structure, callers: readonly Caller[], player: number): Visit {
  const { finished, garrison, health, holder, owner } = structure;
  const units = callers.map(({ unit }) => unit);
  if (holder !== undefined && holder !== player) {
    return { attack: units, build: [], enter: [], move: [] };
  }
  const works = finished ? health < 100 : owner === player;
  const build = works ? callers.filter(({ builds }) => builds).map(({ unit }) => unit) : [];
  const guests = callers.filter(({ unit, enters }) => enters && !build.includes(unit));
  const [nearest] = guests.sort((a, b) => a.distance - b.distance);
  const enter = finished && garrison === undefined && nearest ? [nearest.unit] : [];
  const busy = new Set([...build, ...enter, garrison]);
  return { attack: [], build, enter, move: units.filter((unit) => !busy.has(unit)) };
}

export function structureUnder<T extends Structure>(
  structures: readonly T[],
  kinds: readonly Pick<StructureKind, "width_cm" | "depth_cm">[],
  x: number,
  z: number,
): T | undefined {
  return structures.find((structure) => {
    const kind = kinds[structure.kind];
    const [sin, cos] = [Math.sin(structure.heading), Math.cos(structure.heading)];
    const [dx, dz] = [x - structure.x, z - structure.z];
    const [right, front] = [cos * dx + sin * dz, sin * dx - cos * dz];
    return (
      kind !== undefined &&
      Math.abs(right) <= kind.width_cm / 200 + EASY_M &&
      Math.abs(front) <= kind.depth_cm / 200 + EASY_M
    );
  });
}

/** What was chosen when a place for it was clicked. */
interface Building {
  kind: string;
  units: number[];
  battle: number;
}

export class Structures {
  readonly tool: BuildTool<Building>;
  readonly #view: View;
  readonly #sim: SimClient;
  /** The name of the kind that the tool is about. */
  #kind = "";
  #all: readonly Structure[] = [];
  /** `structureChanges` of the snapshot they were last asked for. */
  #known = -1;
  #asking = false;
  /** Goes up with every new battle, so that late answers are not taken for it. */
  #battle = 0;

  constructor(
    view: View,
    sim: SimClient,
    surface: HTMLElement,
    player: number,
    /** Those who would build now. */
    builders: () => number[],
    order: (action: Action) => void,
    refused: (kind: string) => void,
    /** Whether one of these can be paid now. */
    affords: (kind: string) => boolean,
  ) {
    this.#view = view;
    this.#sim = sim;
    const centimetres = (x: number, z: number): [number, number] => [
      Math.round(x * 100),
      Math.round(z * 100),
    ];
    this.tool = new BuildTool(surface, {
      groundAt: (x, y) => view.groundAt(x, y),
      ahead: () => (-view.rig.pose.heading * Math.PI) / 180,
      chosen: () => ({ kind: this.#kind, units: builders(), battle: this.#battle }),
      preview: async ({ kind }, { x, z, towards }) => {
        const site = { at_cm: centimetres(x, z), towards_cm: centimetres(...towards) };
        const question = { site_preview: { player, kind, ...site } };
        const answer = decodeSite(await sim.call("query", question));
        return { ...answer, fits: answer.fits && affords(kind) };
      },
      build: ({ kind, units, battle }, { x, z, towards }, queue) => {
        if (battle !== this.#battle) return;
        const site = { at_cm: centimetres(x, z), towards_cm: centimetres(...towards) };
        order({ build: { units, kind, ...site, queue } });
      },
      refused: ({ kind, battle }) => {
        if (battle === this.#battle) refused(kind);
      },
    });
  }

  /** Looks for a place for one of these. */
  place(kind: string): void {
    this.tool.stop();
    this.#kind = kind;
    this.tool.start();
  }

  /** The kind that a place is being looked for. */
  get placed(): string | undefined {
    return this.tool.active ? this.#kind : undefined;
  }

  get all(): readonly Structure[] {
    return this.#all;
  }

  /** The one at a point on the ground. */
  at(x: number, z: number): Structure | undefined {
    return structureUnder(this.#all, this.#sim.info?.structures ?? [], x, z);
  }

  /** The one that a unit is inside. */
  heldBy(unit: number): Structure | undefined {
    return this.#all.find(({ garrison }) => garrison === unit);
  }

  /** For a new battle. */
  reset(): void {
    this.#battle++;
    this.#known = -1;
    this.#all = [];
    this.tool.stop();
  }

  /** Call once per drawn frame. */
  frame(): void {
    const { newest } = this.#sim.playback;
    if (!newest || newest.structureChanges === this.#known || this.#asking) return;
    this.#known = newest.structureChanges;
    void this.#refresh();
  }

  async #refresh(): Promise<void> {
    this.#asking = true;
    const battle = this.#battle;
    try {
      const all = decodeStructures(await this.#sim.call("query", "structures"));
      if (battle !== this.#battle) return;
      this.#all = all;
      this.#view.structures.show(this.#all);
    } finally {
      this.#asking = false;
    }
  }
}
