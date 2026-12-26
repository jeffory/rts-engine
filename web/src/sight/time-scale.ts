/** The waves to come on a scale of time. They move along it towards now. */

import { cardFor } from "../cards/subjects.ts";
import type { BattleStatus } from "../sim/battle.ts";
import type { UnitKind } from "../sim/module.ts";
import { clock, count } from "../words.ts";
import { make, makeButton, name as nameIt, show, write } from "./dom.ts";
import { mark } from "./pictures.ts";

type Named = Pick<UnitKind, "name">;

export function describeWave(
  { waves, coming, until, units }: BattleStatus,
  kinds: readonly Named[],
): { name: string; time: string; brings: string[]; todo: string } {
  if (coming === 0) {
    return { name: "No more waves", time: "", brings: [], todo: "Destroy everyone who is left" };
  }
  const number = waves - coming + 1;
  const first = number === 1 ? "First wave" : `Wave ${number}`;
  const name = coming === 1 ? "Last wave" : `${first} of ${waves}`;
  const brings = units.map((some) => count(some.count, kinds[some.kind]?.name ?? "?"));
  return { name, time: clock(until[0] ?? 0), brings, todo: "" };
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
  readonly #todo = make("span");
  /** Who comes, to be pointed at one by one. */
  readonly #brings = make("span", "brings");
  readonly #next = make(
    "div",
    "soon",
    this.#countdown,
    make("p", "", this.#name, this.#todo, this.#brings),
  );
  #brought = "";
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

  update(status: BattleStatus, kinds: readonly Named[]): void {
    if (this.#span === 0) {
      this.#span = spanOf(status.until);
      this.#scale.style.setProperty("--minutes", String(this.#span / 60));
    }
    const { name, time, brings, todo } = describeWave(status, kinds);
    write(this.#countdown, time);
    write(this.#name, name);
    write(this.#todo, todo);
    this.#bring(status.units, brings, kinds);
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

  /** They stay the same parts of the page until others come, or a card would close. */
  #bring(units: BattleStatus["units"], words: readonly string[], kinds: readonly Named[]): void {
    const brought = words.join();
    if (brought === this.#brought) return;
    this.#brought = brought;
    const all = units.map(({ kind, count }, i) => {
      // With the space before it, as the text of the page has to read well too.
      const [size, rest] = [String(count), (words[i] ?? "").replace(/^\d+/, "")];
      const picture = mark(kinds[kind]?.name ?? "?");
      const one = makeButton("", picture, make("span", "", size), make("span", "name", rest));
      nameIt(one, words[i] ?? "");
      cardFor(one, () => ({ about: "wave", kind, count }));
      return one;
    });
    this.#brings.replaceChildren(...all);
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
