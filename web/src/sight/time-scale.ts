/** The waves to come on a scale of time. They move along it towards now. */

import type { BattleStatus } from "../sim/battle.ts";
import type { UnitKind } from "../sim/module.ts";
import { clock, listed } from "../words.ts";
import { make, show, write } from "./dom.ts";

export function describeWave(
  { waves, coming, until, units }: BattleStatus,
  kinds: readonly Pick<UnitKind, "name">[],
): { name: string; time: string; detail: string } {
  if (coming === 0) {
    return { name: "No more waves", time: "", detail: "Destroy everyone who is left" };
  }
  const number = waves - coming + 1;
  const first = number === 1 ? "First wave" : `Wave ${number}`;
  const name = coming === 1 ? "Last wave" : `${first} of ${waves}`;
  return { name, time: clock(until[0] ?? 0), detail: listed(units, kinds) };
}

/** How many seconds the scale needs for all of them: whole minutes. */
export const spanOf = (until: readonly number[]): number =>
  Math.max(1, Math.ceil((until.at(-1) ?? 0) / 60)) * 60;

export const marksOn = (
  { waves, coming, until }: Pick<BattleStatus, "waves" | "coming" | "until">,
  span: number,
): { number: number; percent: number }[] =>
  until.map((seconds, i) => ({
    number: waves - coming + 1 + i,
    percent: Math.min(100, (100 * seconds) / span),
  }));

export class TimeScale {
  readonly element = make("div", "time");
  readonly #scale = make("div", "ruler");
  readonly #now = make("i", "now", "Now");
  readonly #waves = make("div");
  readonly #countdown = make("b");
  readonly #name = make("strong");
  readonly #detail = make("span");
  readonly #next = make("div", "soon", this.#countdown, make("p", "", this.#name, this.#detail));
  readonly #lastTime = make("b");
  readonly #last = make("div", "until", "last wave, ", this.#lastTime);
  /** In seconds. It stays the same for a whole battle. */
  #span = 0;

  constructor() {
    this.element.append(this.#scale, this.#now, this.#waves, this.#next, this.#last);
  }

  /** For a new battle. */
  reset(): void {
    this.#span = 0;
  }

  update(status: BattleStatus, kinds: readonly Pick<UnitKind, "name">[]): void {
    if (this.#span === 0) {
      this.#span = spanOf(status.until);
      this.#scale.style.setProperty("--minutes", String(this.#span / 60));
    }
    const { name, time, detail } = describeWave(status, kinds);
    write(this.#countdown, time);
    write(this.#name, name);
    write(this.#detail, detail);
    this.element.classList.toggle("over", status.coming === 0);

    const marks = marksOn(status, this.#span);
    while (this.#waves.childElementCount > marks.length) this.#waves.lastElementChild?.remove();
    marks.forEach(({ number, percent }, i) => {
      const wave = (this.#waves.children[i] ?? this.#add()) as HTMLElement;
      put(wave, percent);
      write(wave.firstElementChild as HTMLElement, String(number));
    });
    const [first, last] = [marks[0], marks.at(-1)];
    put(this.#next, first?.percent ?? 0);
    show(this.#last, marks.length > 1);
    put(this.#last, last?.percent ?? 0);
    write(this.#lastTime, clock(status.until.at(-1) ?? 0));
  }

  #add(): HTMLElement {
    const wave = make("div", "wave", make("b"));
    this.#waves.append(wave);
    return wave;
  }
}

/** The styles move it there without a new layout of the page. */
function put({ style }: HTMLElement, percent: number): void {
  const at = `${percent.toFixed(2)}%`;
  if (style.getPropertyValue("--at") !== at) style.setProperty("--at", at);
}
