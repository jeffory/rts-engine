/**
 * What the simulation says about an order before it is given: how well the
 * selected units could hurt the enemy below the mouse, and where they can get
 * to. Asked now and then, and never in every frame.
 */

import type { Ground } from "./input/facing.ts";
import type { Query } from "./sim/module.ts";
import { type Chance, decodeChance, OpenGround } from "./sim/outlook.ts";

/** Tanks turn, and with them the side that would be hit. */
const HARM_TICKS = 5;
/** Shells and spades hardly ever close a way. */
const GROUND_TICKS = 20;

/** Who would be sent, and at whom. */
export interface Prospect {
  units: number[];
  /** Differs whenever the units do. */
  version: number;
  tick: number;
  enemy: number | undefined;
}

/** A question that has been asked, and is asked again after a while. */
interface Asked {
  version: number;
  tick: number;
  enemy?: number;
}

export class Outlook {
  readonly #ask: (query: Query) => Promise<ArrayBuffer>;
  #aboutHarm: Asked | undefined;
  #aboutGround: Asked | undefined;
  /** The last question about harm that was answered. */
  #answered: Asked | undefined;
  #waitsForHarm = false;
  #waitsForGround = false;
  #chance: { enemy: number; now: Chance | undefined } | undefined;
  /** Another answer than the one that is shown. It has to come twice. */
  #doubt: Chance | undefined;
  #ground: OpenGround | undefined;

  constructor(ask: (query: Query) => Promise<ArrayBuffer>) {
    this.#ask = ask;
  }

  /** Call once per drawn frame while a click would give an order. */
  frame({ units, version, tick, enemy }: Prospect): void {
    if (units.length === 0) {
      this.forget();
      return;
    }
    const due = (asked: Asked | undefined, ticks: number) =>
      !asked || asked.version !== version || tick < asked.tick || tick >= asked.tick + ticks;
    if (!this.#waitsForGround && due(this.#aboutGround, GROUND_TICKS)) {
      this.#aboutGround = { version, tick };
      void this.#askGround(this.#aboutGround, units);
    }
    if (enemy === undefined || this.#waitsForHarm) return;
    if (this.#aboutHarm?.enemy !== enemy || due(this.#aboutHarm, HARM_TICKS)) {
      this.#aboutHarm = { version, tick, enemy };
      void this.#askHarm(this.#aboutHarm, units, enemy);
    }
  }

  /** How well they could hurt this very enemy, once that is known. */
  against(enemy: number): Chance | undefined {
    return this.#chance?.enemy === enemy ? this.#chance.now : undefined;
  }

  /**
   * Whether they can get this close to a place, in metres. As long as nothing
   * is known, they can.
   */
  leadsTo(at: Ground, within: number): boolean {
    return this.#ground?.near(at, within) ?? true;
  }

  forget(): void {
    this.#aboutHarm = this.#aboutGround = undefined;
    this.#chance = this.#doubt = this.#ground = undefined;
  }

  async #askGround(asked: Asked, units: number[]): Promise<void> {
    this.#waitsForGround = true;
    try {
      const answer = await this.#ask({ open_to: { units } });
      if (this.#aboutGround === asked) this.#ground = new OpenGround(answer);
    } finally {
      this.#waitsForGround = false;
    }
  }

  async #askHarm(asked: Asked, units: number[], enemy: number): Promise<void> {
    this.#waitsForHarm = true;
    try {
      const answer = decodeChance(await this.#ask({ harm: { units, target: enemy } }));
      if (this.#aboutHarm !== asked) return;
      const last = this.#answered;
      this.#answered = asked;
      const again =
        last?.enemy === enemy &&
        last.version === asked.version &&
        asked.tick - last.tick < 2 * HARM_TICKS;
      this.#take(enemy, answer, again);
    } finally {
      this.#waitsForHarm = false;
    }
  }

  /** If they were asked about just before, they keep what is shown for once. */
  #take(enemy: number, answer: Chance | undefined, again: boolean): void {
    const shown = this.against(enemy);
    const differs = (from: Chance | undefined) =>
      from?.harm !== answer?.harm ||
      from?.catch !== answer?.catch ||
      from?.charge !== answer?.charge;
    if (again && shown && differs(shown) && differs(this.#doubt)) {
      this.#doubt = answer;
      return;
    }
    this.#doubt = undefined;
    this.#chance = { enemy, now: answer };
  }
}
