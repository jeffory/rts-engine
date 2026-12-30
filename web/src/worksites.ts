/**
 * What is being built and dug: how far it has come, shown above it, and what
 * the selected engineers would do about whatever is below the mouse.
 */

import { type IconName, icon } from "./icons.ts";
import { TRENCH, workOf } from "./line-works.ts";
import { show } from "./sight/dom.ts";
import type { StructureKind } from "./sim/module.ts";
import { stays } from "./sim/obstacle.ts";
import type { Structure } from "./sim/structures.ts";
import type { Trench } from "./sim/trenches.ts";

export type Work = "build" | "grow" | "repair" | "dig" | "lay" | "mend";

/** Something unfinished, with the point that its badge belongs to. */
export interface Worksite {
  key: string;
  work: Work;
  percent: number;
  x: number;
  z: number;
  /** Metres above the ground. */
  up: number;
  /** Nobody can go on with it, because of someone who will not leave. */
  held: boolean;
}

/** Marks around a ring, which light up one after the other. */
const TICKS = 40;
const RING =
  '<circle cx="24" cy="24" r="23.5"/>' +
  Array.from({ length: TICKS }, (_, i) => {
    const turn = ((i + 0.5) * 360) / TICKS;
    return `<line x1="24" y1="1.5" x2="24" y2="8" transform="rotate(${turn} 24 24)"/>`;
  }).join("");

interface Spot {
  x: number;
  y: number;
}

/** Buildings are built and repaired, trenches are dug and mended, sandbags are laid. */
const ICONS: Record<Work, IconName> = {
  build: "hammer",
  grow: "grow",
  repair: "hammer",
  dig: "spade",
  lay: "spade",
  mend: "spade",
};
const WORDS: Record<Work, string> = {
  build: "Build",
  grow: "Grow",
  repair: "Repair",
  dig: "Dig",
  lay: "Lay",
  mend: "Repair",
};

/** Everything of one player's that is not finished, or of everybody's if none is given. */
export function worksites(
  structures: readonly Structure[],
  kinds: readonly Pick<StructureKind, "height_cm" | "grows">[],
  trenches: readonly Trench[],
  player: number | undefined,
): Worksite[] {
  const isTheirs = (owner: number | undefined) => player === undefined || owner === player;
  const sites: Worksite[] = [];
  for (const { id, owner, kind, finished, health, x, z, obstacle } of structures) {
    if (finished || !isTheirs(owner)) continue;
    const up = (kinds[kind]?.height_cm ?? 0) / 100;
    const work = kinds[kind]?.grows ? "grow" : "build";
    const held = stays(obstacle);
    sites.push({ key: `structure ${id}`, work, percent: health, x, z, up, held });
  }
  for (const plan of trenches) {
    const { id, owner, percent, sections } = plan;
    const useful = sections.filter(({ state }) => state !== "blocked");
    const middle = useful[useful.length >> 1];
    if (!middle || !isTheirs(owner)) continue;
    const held = useful.every(({ state, obstacle }) => state === "done" || stays(obstacle));
    const { x, z } = middle;
    const work = workOf(plan) === TRENCH ? "dig" : "lay";
    sites.push({ key: `trench ${id}`, work, percent, x, z, up: 0, held });
  }
  return sites;
}

/** What a click would do, said beside the mouse. */
export interface Hint {
  picture: IconName;
  words: string;
}

/** `but` is why nobody can do it yet. */
export const offerOf = (work: Work, percent: number, but?: string): Hint => ({
  picture: ICONS[work],
  // Nobody works on what grows, so a click can only begin it.
  words: `${WORDS[work]} ${work === "grow" ? "here" : `${percent}%`}${but ? `. ${but}` : ""}`,
});

interface Badge {
  element: HTMLElement;
  ticks: NodeListOf<SVGLineElement>;
}

export class WorksiteBadges {
  readonly #all = document.createElement("div");
  readonly #hint = document.createElement("div");
  readonly #badges = new Map<string, Badge>();
  #said = "";

  constructor() {
    this.#all.id = "sites";
    this.#hint.id = "work";
    this.#hint.hidden = true;
    document.body.append(this.#all, this.#hint);
  }

  /** Call when anything about them has changed. */
  update(sites: readonly Worksite[]): void {
    const keys = new Set(sites.map(({ key }) => key));
    for (const [key, { element }] of this.#badges) {
      if (keys.has(key)) continue;
      element.remove();
      this.#badges.delete(key);
    }
    for (const { key, work, percent, held } of sites) {
      const badge = this.#badges.get(key) ?? this.#add(key, work);
      const done = Math.round((percent * TICKS) / 100);
      badge.ticks.forEach((tick, i) => {
        tick.classList.toggle("done", i < done);
      });
      badge.element.classList.toggle("held", held);
      badge.element.setAttribute("aria-valuenow", `${percent}`);
    }
  }

  /** Once per frame: `onPage` says where a point above the ground is. */
  place(
    sites: readonly Worksite[],
    onPage: (x: number, z: number, up: number) => Spot | undefined,
  ): void {
    for (const { key, x, z, up } of sites) {
      const badge = this.#badges.get(key);
      if (!badge) continue;
      const at = onPage(x, z, up);
      show(badge.element, at !== undefined);
      if (at) put(badge.element, at, "translate(-50%, -100%)");
    }
  }

  /** Beside the mouse, or nothing if there is nothing to do where it is. */
  hint(hint: Hint | undefined, mouse: Spot | undefined): void {
    show(this.#hint, hint !== undefined && mouse !== undefined);
    if (!hint || !mouse) return;
    const { picture, words } = hint;
    if (words !== this.#said) {
      this.#said = words;
      this.#hint.replaceChildren(icon(picture), words);
    }
    put(this.#hint, { x: mouse.x + 16, y: mouse.y + 14 });
  }

  #add(key: string, work: Work): Badge {
    const element = document.createElement("div");
    element.setAttribute("role", "progressbar");
    element.setAttribute("aria-label", WORDS[work]);
    const circles = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    circles.setAttribute("viewBox", "0 0 48 48");
    circles.setAttribute("class", "ring");
    circles.innerHTML = RING;
    element.append(circles, icon(ICONS[work]));
    this.#all.append(element);
    const badge = { element, ticks: circles.querySelectorAll("line") };
    this.#badges.set(key, badge);
    return badge;
  }
}

/** Whole pixels, or the letters would blur. */
export function put({ style }: HTMLElement, { x, y }: Spot, then = ""): void {
  style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) ${then}`;
}
