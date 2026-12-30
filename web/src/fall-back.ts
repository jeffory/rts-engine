/** Everything the page does about falling back: where to, who does, and who gets new people there. */

import { centimetres } from "./cover-preview.ts";
import { PlaceTool } from "./input/place-tool.ts";
import type { Ring } from "./render/refuge-marks.ts";
import type { View } from "./render/view.ts";
import { getsBetter, type Roster, type UnitState } from "./sight/roster.ts";
import { type PlaceWords, type SquadSign, SquadSigns } from "./sight/squad-signs.ts";
import type { SimClient } from "./sim/client.ts";
import type { Action } from "./sim/module.ts";
import { decodeRefuge, isJoined, Kept, type Refuge } from "./sim/refuge.ts";
import { Order } from "./sim/snapshot.ts";

/** How often the page asks where the place is. */
const ASK_MS = 250;
/** A place that was just chosen is shown for this long. */
const CHOSEN_MS = 3_000;

export class FallBack {
  readonly tool: PlaceTool;
  readonly signs = new SquadSigns();
  /** Undefined before the first answer, and in a battle without one. */
  refuge: Refuge | undefined;
  /** Whether the mouse rests on the button for it. */
  pointed = false;

  readonly #view: View;
  readonly #sim: SimClient;
  readonly #player: number;
  readonly #order: (action: Action) => void;
  /** The answer that the roster has. */
  #told: Refuge | undefined;
  #nextAsk = 0;
  #shownUntil = 0;
  /** Goes up with every new battle, so that late answers are not taken for it. */
  #battle = 0;
  #signs: SquadSign[] = [];
  #words: PlaceWords[] = [];

  constructor(
    view: View,
    sim: SimClient,
    surface: HTMLElement,
    player: number,
    order: (action: Action) => void,
  ) {
    [this.#view, this.#sim, this.#player, this.#order] = [view, sim, player, order];
    this.tool = new PlaceTool(surface, {
      groundAt: (x, y) => view.groundAt(x, y),
      choose: (at) => {
        view.commands.ping(at.x, at.z);
        this.#choose({ at_cm: centimetres(at) });
      },
    });
  }

  /** For a new battle. */
  reset(): void {
    this.#battle++;
    this.refuge = undefined;
    this.#nextAsk = this.#shownUntil = 0;
    this.#signs = [];
    this.#words = [];
    this.tool.stop();
  }

  /** Back to the edge of the map. */
  toEdge(): void {
    this.tool.stop();
    this.#choose({});
  }

  /** Call once per drawn frame, before it is drawn. */
  frame(now: number, roster: Roster): void {
    this.tool.frame();
    if (now >= this.#nextAsk) {
      this.#nextAsk = now + ASK_MS;
      void this.#ask();
    }
    const tended = this.refuge?.tended ?? [];
    if (this.refuge !== this.#told) {
      this.#told = this.refuge;
      roster.tend(tended, this.refuge?.left);
    }
    const { watched } = this.#sim;
    const told = [...roster.units.values()].filter(
      ({ owner }) => watched || owner === this.#player,
    );
    this.#signs = told.flatMap((state) => signOf(state) ?? []);
    const waits = tended.some(({ kept }) => kept !== Kept.nobodyLeft);
    // A charge has nothing to do with the place.
    const goes = this.#signs.some(({ picture }) => picture !== "charge");
    const shown = goes || waits || this.pointed || now < this.#shownUntil;
    const marks = placesOf(this.refuge, shown, this.tool.active ? this.tool.at : undefined);
    const named = marks.filter(({ words }) => words);
    this.#words = named.map(({ x, z, radius, words }) => ({ x, z: z - radius, words }));
    this.#view.refuge.show(marks);
  }

  /** Call once per drawn frame, after the camera has moved. */
  place(): void {
    const { frame } = this.#sim.playback;
    this.signs.frame(this.#signs, this.#words, frame, (...at) => this.#view.onPage(...at));
  }

  #choose(where: { at_cm?: [number, number] }): void {
    this.#order({ fall_back_to: where });
    this.#shownUntil = performance.now() + CHOSEN_MS;
    this.#nextAsk = 0;
  }

  async #ask(): Promise<void> {
    if (!this.#sim.info || this.#sim.watched) return;
    const battle = this.#battle;
    const answer = await this.#sim.call("query", { refuge: { player: this.#player } });
    if (battle === this.#battle) this.refuge = decodeRefuge(answer);
  }
}

/** What is said above a unit, if it falls back, charges or gets better. */
export function signOf(state: Pick<UnitState, "unit" | "order" | "tended">): SquadSign | undefined {
  const { unit, order, tended } = state;
  if (order === Order.FallBack) return { unit, picture: "back", words: "" };
  if (order === Order.Charge) return { unit, picture: "charge", words: "" };
  if (!tended || !getsBetter(state)) return undefined;
  const { has, full, percent, health } = tended;
  if (isJoined(tended)) return { unit, picture: "joins", words: `${has} of ${full}`, percent };
  return { unit, picture: "joins", words: `${health}%`, percent: health };
}

/** The rings to be shown, and what is said at each. `at` is where one is being chosen. */
export function placesOf(
  refuge: Refuge | undefined,
  shown: boolean,
  at: { x: number; z: number } | undefined,
): (Ring & { words: string })[] {
  if (!refuge) return [];
  const { x, z, radius, edge, chosen, left } = refuge;
  // The sign beside the mouse says what it is.
  if (at) return [{ ...at, radius, words: "" }];
  if (!shown) return [];
  const come = left > 0 ? `${left} can still come` : "Nobody left to come";
  if (!chosen) return [{ x, z, radius, words: `Fall-back point. ${come}` }];
  return [
    { x, z, radius, words: "Fall-back point" },
    { ...edge, radius, words: `New people come here. ${come}` },
  ];
}
