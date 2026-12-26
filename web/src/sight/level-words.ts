/** Says it above a unit of ours when it has just got better. */

import type { Frame } from "../sim/interpolator.ts";
import type { Level } from "../sim/module.ts";
import { make } from "./dom.ts";
import { RankMark } from "./rank.ts";
import type { UnitState } from "./roster.ts";

/** In real seconds. The styles fade it out by then. */
const SHOWN_S = 4;
/** Above the ground, so that it is over the bar with the health. */
const UP_M = 4.2;

interface Step {
  unit: number;
  level: number;
}

/** Finds whose level has gone up since the last look. */
export class Climb {
  readonly #player: number;
  #known = new Map<number, number>();

  constructor(player: number) {
    this.#player = player;
  }

  /** For a new battle. */
  clear(): void {
    this.#known.clear();
  }

  look(units: Iterable<Pick<UnitState, "unit" | "owner" | "learned">>): Step[] {
    const before = this.#known;
    this.#known = new Map();
    const steps: Step[] = [];
    for (const { unit, owner, learned } of units) {
      if (owner !== this.#player) continue;
      const level = learned?.level ?? 0;
      this.#known.set(unit, level);
      if (level > (before.get(unit) ?? level)) steps.push({ unit, level });
    }
    return steps;
  }
}

/** Where the middle of the lower edge is, and how large it is. */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How high each word is so that none covers another. The first ones stay where they are. */
export function apart(words: readonly Box[]): number[] {
  const placed: Box[] = [];
  for (const word of words) {
    const box = { ...word };
    const covered = (other: Box) =>
      Math.abs(box.x - other.x) < (box.width + other.width) / 2 &&
      box.y > other.y - other.height &&
      other.y > box.y - box.height;
    for (let other = placed.find(covered); other; other = placed.find(covered))
      box.y = other.y - other.height;
    placed.push(box);
  }
  return placed.map(({ y }) => y);
}

export interface Lens {
  /** Where a place is on the page. */
  onPage(x: number, z: number, up: number): { x: number; y: number } | undefined;
  /** Whether the player can see it now. */
  sees(x: number, z: number): boolean;
}

interface Word extends Box {
  element: HTMLElement;
  /** Seconds. */
  left: number;
}

export class LevelWords {
  readonly element = make("div");
  readonly #climb: Climb;
  readonly #live = new Map<number, Word>();
  #seen: unknown;

  constructor(player: number) {
    this.#climb = new Climb(player);
    this.element.id = "level-words";
  }

  /** For a new battle. */
  clear(): void {
    this.#climb.clear();
    this.#live.clear();
    this.element.replaceChildren();
  }

  /** `snapshot` is what the units were last changed for. */
  look(
    snapshot: unknown,
    units: ReadonlyMap<number, UnitState>,
    levels: readonly Level[],
    lens: Lens,
  ): void {
    if (snapshot === this.#seen) return;
    this.#seen = snapshot;
    for (const { unit, level } of this.#climb.look(units.values())) {
      const at = units.get(unit);
      if (at && lens.sees(at.x, at.z)) this.#say(unit, level, levels[level - 1]?.name ?? "");
    }
  }

  /** Call once per drawn frame, with the real time that has passed. */
  frame(seconds: number, frame: Frame, lens: Lens): void {
    for (const [unit, word] of this.#live) {
      word.left -= seconds;
      const middle = middleOf(unit, frame);
      const spot = middle && lens.onPage(middle.x, middle.z, UP_M);
      if (!spot || word.left <= 0) {
        word.element.remove();
        this.#live.delete(unit);
        continue;
      }
      Object.assign(word, spot);
    }
    const words = [...this.#live.values()];
    const heights = apart(words);
    words.forEach(({ element, x, y }, i) => {
      element.style.transform = `translate(${x}px, ${heights[i] ?? y}px)`;
    });
  }

  #say(unit: number, level: number, name: string): void {
    this.#live.get(unit)?.element.remove();
    const mark = new RankMark();
    mark.update({ level, percent: 0 });
    const element = make("p", "level-word", make("span", "", mark.element, name));
    this.element.append(element);
    // Measured once, when it is there anyway.
    const { offsetWidth: width, offsetHeight: height } = element;
    this.#live.set(unit, { element, left: SHOWN_S, x: 0, y: 0, width, height });
  }
}

/** Where a unit is drawn. Undefined if nobody of it is left. */
function middleOf(unit: number, frame: Frame): { x: number; z: number } | undefined {
  let [x, z, count] = [0, 0, 0];
  for (let i = 0; i < frame.count; i++) {
    if (frame.unitIds[i] !== unit) continue;
    x += frame.x[i] ?? 0;
    z += frame.z[i] ?? 0;
    count++;
  }
  return count > 0 ? { x: x / count, z: z / count } : undefined;
}
