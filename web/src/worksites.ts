/**
 * What is being built and dug: how far it has come, shown above it, and what
 * the selected engineers would do about whatever is below the mouse.
 */

import { type IconName, icon } from "./icons.ts";
import type { Held } from "./render/structure-view.ts";
import type { StructureKind } from "./sim/module.ts";
import type { Trench } from "./sim/trenches.ts";

export type Work = "build" | "repair" | "dig";

/** Something unfinished, with the point that its badge belongs to. */
export interface Worksite {
  key: string;
  work: Work;
  percent: number;
  x: number;
  z: number;
  /** Metres above the ground. */
  up: number;
}

const RING =
  '<circle cx="24" cy="24" r="19" stroke="#5a4e3b"/>' +
  '<circle cx="24" cy="24" r="19" stroke="#f0c35a" pathLength="100" stroke-dasharray="0 100"/>';

interface Spot {
  x: number;
  y: number;
}

const ICONS: Record<Work, IconName> = { build: "hammer", repair: "hammer", dig: "spade" };
const WORDS: Record<Work, string> = { build: "Build", repair: "Repair", dig: "Dig" };

/** Everything of one player's that is not finished. */
export function worksites(
  structures: readonly Held[],
  kinds: readonly Pick<StructureKind, "height_cm">[],
  trenches: readonly Trench[],
  player: number,
): Worksite[] {
  const sites: Worksite[] = [];
  for (const { id, owner, kind, finished, health, x, z } of structures) {
    if (finished || owner !== player) continue;
    const up = (kinds[kind]?.height_cm ?? 0) / 100;
    sites.push({ key: `structure ${id}`, work: "build", percent: health, x, z, up });
  }
  for (const { id, owner, percent, sections } of trenches) {
    const useful = sections.filter(({ state }) => state !== "blocked");
    const middle = useful[useful.length >> 1];
    if (!middle || owner !== player) continue;
    sites.push({ key: `trench ${id}`, work: "dig", percent, x: middle.x, z: middle.z, up: 0 });
  }
  return sites;
}

interface Badge {
  element: HTMLElement;
  /** Its dashes are one line as long as the work has come, of 100. */
  ring: SVGElement;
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
    for (const { key, work, percent } of sites) {
      const badge = this.#badges.get(key) ?? this.#add(key, work);
      badge.ring.setAttribute("stroke-dasharray", `${percent} 100`);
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
      badge.element.hidden = !at;
      if (at) put(badge.element, at, "translate(-50%, -100%)");
    }
  }

  /** Beside the mouse, or nothing if there is nothing to do where it is. */
  offer(offer: { work: Work; percent: number } | undefined, mouse: Spot | undefined): void {
    this.#hint.hidden = !offer || !mouse;
    if (!offer || !mouse) return;
    const { work, percent } = offer;
    const words = `${WORDS[work]} ${percent}%`;
    if (words !== this.#said) {
      this.#said = words;
      this.#hint.replaceChildren(icon(ICONS[work]), words);
    }
    put(this.#hint, { x: mouse.x + 16, y: mouse.y + 14 });
  }

  #add(key: string, work: Work): Badge {
    const element = document.createElement("div");
    element.setAttribute("role", "progressbar");
    element.setAttribute("aria-label", WORDS[work]);
    const circles = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    circles.setAttribute("viewBox", "0 0 48 48");
    circles.innerHTML = RING;
    element.append(circles, icon(ICONS[work]));
    this.#all.append(element);
    const badge = { element, ring: circles.lastElementChild as SVGElement };
    this.#badges.set(key, badge);
    return badge;
  }
}

/** Whole pixels, or the letters would blur. */
function put({ style }: HTMLElement, { x, y }: Spot, then = ""): void {
  style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) ${then}`;
}
