/** What a brood carrier is seen doing. It walks, waits, and turns into a nest. */

import type { Actor, Situation } from "../figures.ts";
import type { Gait } from "../gait.ts";
import { step } from "../joints.ts";
import { incline, type Slope } from "../place.ts";
import { Spring } from "../spring.ts";
import { fallen, seated } from "./down.ts";
import { gaitOf } from "./gait.ts";
import type { Pose } from "./pose.ts";
import { HOMES } from "./rig.ts";

export { DEATH_SECONDS as STILL_AFTER, SITS_SECONDS } from "./down.ts";
export { bend, type Pose } from "./pose.ts";

/** How far ahead and behind it feels the ground, in metres. */
const FEELS_M = 1.3;
/** How fast it tilts with the ground, per second, and how much of it. */
const [TILT_RATE, TILTS] = [4, 0.95];
/** Its weight goes to the other side of a foot in the air, so far and so fast. */
const [LEANS_M, LEANS_AHEAD_M, SHIFTS] = [0.09, 0.05, 7];
/** How high a foot is lifted at most. */
const HIGH_M = 0.34;
/** What each foot that comes down does to the body and to the sac. */
const [DIPS, SQUASHES, NODS] = [0.5, 0.42, 0.16];
/** The sac leans so much for each metre per second that is gained or lost. */
const LAGS = 0.3;
/** One breath takes so long. */
const BREATH_SECONDS = 4.4;

const TURN = 2 * Math.PI;
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));

export class Carrier implements Actor<Pose> {
  readonly #id: number;
  readonly #gait: Gait;
  #heading: number | undefined;
  #slope: Slope | undefined;
  #seconds: number;
  #speed = 0;
  /** Where its weight is. */
  #side = 0;
  #ahead = 0;
  readonly #down = HOMES.map(() => true);
  readonly #dip = new Spring(170, 14);
  /** The sac is soft, and swings long after everything else. */
  readonly #squash = new Spring(95, 4);
  readonly #nods = new Spring(60, 3.4);
  readonly #rolls = new Spring(50, 3.4);

  constructor(id: number) {
    this.#id = id;
    this.#gait = gaitOf(id);
    this.#seconds = id * 1.93;
  }

  get doing(): "walk" | "stand" {
    return this.#gait.walks ? "walk" : "stand";
  }

  /** It has no weapon. */
  fire(): void {}

  advance(moved: number, around: Situation, seconds: number): void {
    if (seconds <= 0) return;
    const { heading, went, ground } = around;
    const before = this.#heading ?? heading;
    this.#heading = heading;
    this.#seconds += seconds;
    const [sin, cos] = [Math.sin(before), Math.cos(before)];
    const [x, z] = went ? [went.x, went.z] : [moved * sin, -moved * cos];
    const [ahead, by] = [x * sin - z * cos, heading - before];
    const turned = by - TURN * Math.round(by / TURN);
    this.#gait.advance({ right: x * cos + z * sin, ahead, turned }, seconds);

    const { climb, bank } = incline(ground, FEELS_M);
    const now = this.#slope ?? { climb: climb * TILTS, bank: bank * TILTS };
    const part = Math.min(1, seconds * TILT_RATE);
    this.#slope = {
      climb: now.climb + (climb * TILTS - now.climb) * part,
      bank: now.bank + (bank * TILTS - now.bank) * part,
    };
    const gains = (limit(6, ahead / seconds) - this.#speed) * Math.min(1, 8 * seconds);
    this.#speed += gains;
    this.#nods.push(-LAGS * gains);
    this.#carry(seconds);
  }

  /** The weight goes from foot to foot, and the sac follows later. */
  #carry(seconds: number): void {
    let [side, ahead] = [0, 0];
    this.#gait.feet.forEach(({ planted, lift }, leg) => {
      const home = HOMES[leg] ?? { right: 0, ahead: 0 };
      side -= (Math.sign(home.right) * lift) / HIGH_M;
      ahead -= (Math.sign(home.ahead) * lift) / HIGH_M;
      if (planted && !this.#down[leg]) {
        const hard = 0.5 + 0.5 * step(0, 3, this.#speed);
        this.#dip.push(-DIPS * hard);
        this.#squash.push(-SQUASHES * hard);
        this.#nods.push(NODS * hard * Math.sign(home.ahead));
      }
      this.#down[leg] = planted;
    });
    const share = Math.min(1, SHIFTS * seconds);
    this.#side += (LEANS_M * side - this.#side) * share;
    this.#ahead += (LEANS_AHEAD_M * ahead - this.#ahead) * share;
    this.#dip.advance(seconds);
    this.#squash.advance(seconds);
    this.#nods.advance(seconds);
    this.#rolls.advance(seconds, 1.1 * this.#side);
  }

  pose(): Pose {
    const { climb, bank } = this.#slope ?? { climb: 0, bank: 0 };
    const walk = step(0, 1.5, this.#speed);
    const breath = Math.sin((TURN * this.#seconds) / BREATH_SECONDS);
    // Now and then something moves in there.
    const stirs = Math.max(0, Math.sin(this.#seconds * 0.83)) ** 12 * Math.sin(this.#seconds * 9);
    return {
      // It needs some slack in the knees for its steps.
      up: this.#dip.at - 0.05 - 0.09 * walk - 0.7 * Math.hypot(climb, bank),
      side: this.#side,
      ahead: this.#ahead,
      pitch: 0.02 * walk + 0.25 * this.#ahead,
      roll: 0.45 * this.#side,
      climb,
      bank,
      sac: {
        high: this.#squash.at + 0.022 * breath,
        pitch: this.#nods.at + 0.012 * stirs,
        roll: this.#rolls.at + 0.02 * stirs,
      },
      nod: 0.05 * breath + 0.06 * walk + 0.4 * this.#nods.at,
      look: 0.16 * (1 - walk) * Math.sin(this.#seconds * 0.47) - 0.5 * this.#side,
      feet: this.#gait.feet.map(({ right, ahead, lift, turn }) => ({ right, ahead, lift, turn })),
    };
  }

  sit({ ground }: Situation): (age: number) => Pose {
    return seated(this.pose(), incline(ground, FEELS_M, false));
  }

  die({ ground }: Situation): (age: number) => Pose {
    // The dead do not hang over an edge.
    return fallen(this.pose(), this.#id, incline(ground, FEELS_M, false));
  }
}
