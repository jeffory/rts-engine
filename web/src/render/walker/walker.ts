/** What a walker is seen doing. It follows from what the simulation says. */

import type { Actor, Around, Situation, Struck } from "../figures.ts";
import type { Gait } from "../gait.ts";
import { step } from "../joints.ts";
import { incline, type Slope } from "../place.ts";
import { Spring } from "../spring.ts";
import { recoil } from "../vehicle/vehicle.ts";
import {
  type Arm,
  HIGH,
  IDLE,
  IMPACT_SECONDS,
  lasts,
  strike,
  struckAt,
  swung,
  within,
} from "./arm.ts";
import { wrecked } from "./death.ts";
import { Footing } from "./footing.ts";
import { gaitOf } from "./gait.ts";
import type { Pose } from "./pose.ts";

export { DEATH_SECONDS as STILL_AFTER } from "./death.ts";
export { bend, type Pose } from "./pose.ts";
export { IMPACT_SECONDS };

/** An enemy is close enough to raise the hammer at this distance, in metres. */
const REACH_M = 5.4;
/** It begins with that so long before it gets there. */
const EARLY_SECONDS = 0.7;
/** How long that takes on the way there, between two blows, and if nobody saw it coming. */
const [RAISE_SECONDS, AGAIN_SECONDS, HASTY_SECONDS] = [0.7, 1, 0.22];
/** When it is raised for the next blow, and when it gives up on that. */
const [READY_AFTER, GIVES_UP_AFTER] = [1.4, 5];
const LOWER_SECONDS = 1.1;
/** This far up it can come down. */
const HIGH_ENOUGH = 0.9;
/** How fast the cab turns, in radians per second, and how fast when it has to strike there. */
const [TURNS, HASTY_TURNS] = [1.9, 14];
/** How far ahead and behind it feels the ground, in metres. */
const FEELS_M = 2;
/** How fast it tilts with the ground, per second, and how much of it, as its legs even out the rest. */
const [TILT_RATE, TILTS] = [4, 0.6];
const RUNS = 4;

const TURN = 2 * Math.PI;
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));
const round = (angle: number): number => angle - TURN * Math.round(angle / TURN);

export class Walker implements Actor<Pose> {
  readonly #id: number;
  readonly #gait: Gait;
  readonly #footing: Footing;
  #heading: number | undefined;
  #slope: Slope | undefined;
  #seconds: number;
  #speed = 0;
  /** How far the cab and the gun are turned against the hull. */
  #cab = 0;
  #gun = 0;
  #sinceShot = Number.POSITIVE_INFINITY;
  /** How far the hammer is raised, from 0 to 1. */
  #up = 0;
  /** Set until it is high enough to come down on that. */
  #aim: Around | undefined;
  #target: Around = { right: 0, ahead: 3.4, high: 0 };
  /** Seconds since it began to come down, and from where. */
  #ago = Number.POSITIVE_INFINITY;
  #from: Arm = HIGH;
  /** Its weight on its legs, the cab on its ring, and the hammer on its pin. */
  readonly #dips = new Spring(120, 9);
  readonly #nods = new Spring(90, 6);
  readonly #swings = new Spring(30, 2.6);
  readonly #down = [true, true, true, true];
  #treads: Around[] = [];

  constructor(id: number) {
    this.#id = id;
    this.#gait = gaitOf(id);
    this.#footing = new Footing(this.#gait.feet.length);
    this.#seconds = id * 1.91;
  }

  get doing(): "walk" | "stand" | "raise" | "strike" {
    if (this.#aim || this.#ago < IMPACT_SECONDS + 0.4) return "strike";
    if (this.#up > 0.5) return "raise";
    return this.#gait.walks ? "walk" : "stand";
  }

  get landing(): readonly Around[] {
    return [this.#aim ?? this.#target];
  }

  get treads(): readonly Around[] {
    return this.#treads;
  }

  fire(bearing: number, struck?: Struck): void {
    if (!struck) {
      this.#sinceShot = 0;
      return;
    }
    const side = round(bearing - (this.#heading ?? bearing));
    const far = within(struck.away);
    this.#aim = { right: far * Math.sin(side), ahead: far * Math.cos(side), high: struck.high };
  }

  advance(moved: number, around: Situation, seconds: number): void {
    if (seconds <= 0) return;
    const { heading, aim, went, ground, prey } = around;
    const before = this.#heading ?? heading;
    this.#heading = heading;
    this.#seconds += seconds;
    this.#ago += seconds;
    this.#sinceShot += seconds;
    const [sin, cos] = [Math.sin(before), Math.cos(before)];
    const [x, z] = went ? [went.x, went.z] : [moved * sin, -moved * cos];
    const [ahead, turned] = [x * sin - z * cos, round(heading - before)];
    this.#gait.advance({ right: x * cos + z * sin, ahead, turned }, seconds);
    const faster = (limit(9, ahead / seconds) - this.#speed) * Math.min(1, 6 * seconds);
    this.#speed += faster;

    const lies = around.lies ?? { ...incline(ground, FEELS_M), over: 0 };
    const { climb, bank } = lies;
    const now = this.#slope ?? { climb: climb * TILTS, bank: bank * TILTS };
    const part = Math.min(1, seconds * TILT_RATE);
    this.#slope = {
      climb: now.climb + (climb * TILTS - now.climb) * part,
      bank: now.bank + (bank * TILTS - now.bank) * part,
    };
    this.#footing.advance(this.#gait.feet, ground, lies, heading, seconds);
    this.#turnCab(round(aim - heading), turned, seconds);
    this.#raise(prey, seconds);
    this.#shake(faster, seconds);
  }

  /** The gun points where it shoots, and the cab follows, but for a blow it goes there at once. */
  #turnCab(aim: number, turned: number, seconds: number): void {
    this.#gun = aim;
    const blow = this.#aim ?? (this.#ago < 0.5 ? this.#target : undefined);
    const to = blow ? Math.atan2(blow.right, blow.ahead) : aim;
    const most = (blow ? HASTY_TURNS : TURNS) * seconds;
    this.#cab = round(this.#cab - turned);
    this.#cab = round(this.#cab + limit(most, round(to - this.#cab)));
  }

  /** Raises the hammer in time for the next blow, or lowers it again. */
  #raise(prey: number | undefined, seconds: number): void {
    const close = prey !== undefined && prey < REACH_M + Math.max(0, this.#speed) * EARLY_SECONDS;
    const fights = prey !== undefined && this.#ago < GIVES_UP_AFTER;
    const wants = this.#aim !== undefined || (this.#ago > READY_AFTER && (fights || close));
    const takes = this.#aim ? HASTY_SECONDS : fights ? AGAIN_SECONDS : RAISE_SECONDS;
    const by = wants ? seconds / takes : -seconds / LOWER_SECONDS;
    this.#up = Math.min(1, Math.max(0, this.#up + by));
    if (!this.#aim || this.#up < HIGH_ENOUGH) return;
    this.#from = this.#arm();
    this.#target = this.#aim;
    this.#aim = undefined;
    this.#up = this.#ago = 0;
  }

  /** Every foot that comes down shakes it, and the hammer most of all. */
  #shake(faster: number, seconds: number): void {
    this.#treads = [];
    this.#gait.feet.forEach(({ planted, right, ahead }, leg) => {
      if (planted && !this.#down[leg]) {
        this.#dips.push(-0.42);
        this.#nods.push(ahead > 0 ? 0.22 : -0.16);
        this.#swings.push(0.3 * Math.sign(right));
        this.#treads.push({ right, ahead, high: 0 });
      }
      this.#down[leg] = planted;
    });
    if (this.#ago >= IMPACT_SECONDS && this.#ago - seconds < IMPACT_SECONDS) {
      this.#dips.push(-1.5);
      this.#nods.push(-0.9);
    }
    this.#swings.push(-0.5 * faster);
    for (const spring of [this.#dips, this.#nods, this.#swings]) spring.advance(seconds);
  }

  #arm(): Arm {
    const idle = { ...IDLE, points: IDLE.points + this.#swings.at };
    const up = swung(idle, HIGH, step(0, 1, this.#up));
    // It is heavy, and trembles.
    const held = { ...up, high: up.high + 0.02 * this.#up * Math.sin(this.#seconds * 27) };
    if (lasts(this.#ago) === 0) return held;
    const { right, ahead, high } = this.#target;
    const down = high - this.#body().up;
    return strike(
      this.#from,
      struckAt({ ahead: Math.hypot(right, ahead), high: down }),
      held,
      this.#ago,
    );
  }

  /** What the hull adds to how it stands: back with the hammer, and down with it. */
  #body(): { up: number; leans: number } {
    const raised = step(0, 1, this.#up);
    const falls = Math.min(1, this.#ago / IMPACT_SECONDS) ** 2;
    const struck = falls * lasts(this.#ago);
    const run = step(0, RUNS, this.#speed);
    return {
      up: 0.08 * raised - 0.2 * struck - 0.06 * run + this.#dips.at,
      leans: -0.05 * raised + 0.08 * struck,
    };
  }

  pose(): Pose {
    const { climb, bank } = this.#slope ?? { climb: 0, bank: 0 };
    const { feet } = this.#gait;
    const lift = (leg: number) => feet[leg]?.lift ?? 0;
    // Its weight goes over to the feet that are down.
    const over = limit(1, (lift(0) + lift(2) - lift(1) - lift(3)) / 0.9);
    const nose = limit(1, (lift(0) + lift(1) - lift(2) - lift(3)) / 0.9);
    const { up, leans } = this.#body();
    const [sin, cos] = [Math.sin(this.#cab), Math.cos(this.#cab)];
    const idles = Math.sin(this.#seconds * 1.1) * 0.012;
    return {
      up: up + idles,
      side: 0.09 * over + 0.6 * leans * sin,
      ahead: -0.07 * nose + 0.6 * leans * cos,
      pitch: leans * cos - 0.018 * nose,
      roll: leans * sin + 0.022 * over,
      climb,
      bank,
      cab: this.#cab,
      nod: this.#nods.at,
      gun: this.#gun,
      raised: 0,
      recoil: recoil(this.#sinceShot),
      arm: this.#arm(),
      feet: this.#footing.place(feet, this.#heading ?? 0),
    };
  }

  die({ ground, lies }: Situation): (age: number) => Pose {
    const { climb, bank } = lies ?? incline(ground, FEELS_M, false);
    return wrecked(this.pose(), this.#id, { climb, bank });
  }
}
