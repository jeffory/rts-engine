/** What a latcher, a quillback or a burster is seen doing. It follows from what the simulation says. */

import { mix } from "../creature/pose.ts";
import type { Actor, Situation, Struck } from "../figures.ts";
import { Gait } from "../gait.ts";
import { step } from "../joints.ts";
import { incline, type Slope } from "../place.ts";
import { Spring } from "../spring.ts";
import type { Pose } from "./pose.ts";
import { BEASTS, type Beast, type Kind, TAIL_BONES } from "./rig.ts";

export { bend, type Pose } from "./pose.ts";

/** The dead no longer move after so many seconds. */
export const STILL_AFTER = 1.1;
/** A quillback raises its quills for enemies up to this far away, and a burster swells. In metres. */
export const [RAISES_M, SWELLS_M] = [65, 7];
/** It is busy with a blow or a shot for so long. */
const [BITES_SECONDS, SHOOTS_SECONDS] = [1.2, 0.55];
/** How far ahead and behind it feels the ground, in metres. */
const FEELS_M = 0.6;
/** How fast it tilts with the ground, per second, and how much of it. */
const [TILT_RATE, TILTS] = [9, 0.9];
/** It leans into its run as far as it does at this speed, in metres per second. */
const RUNS = 5;
/** How fast it gets ready for an enemy, and how fast it gives up on one, per second. */
const [READY_RATE, CALM_RATE] = [2.6, 0.9];
const [FALLS_SECONDS, ROCKS_SECONDS] = [0.42, 0.3];

const TURN = 2 * Math.PI;
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));
/** From 0 up to 1 and back, over some seconds and highest early on. */
const pulse = (seconds: number, long: number): number =>
  seconds >= long ? 0 : Math.sin(Math.PI * Math.sqrt(seconds / long));

/** How each holds itself. All get what they all have in common, and change that. */
interface State {
  seconds: number;
  /** How far the wave has gone that runs through its body, which is quicker while it runs. */
  wave: number;
  run: number;
  /** How ready it is for an enemy, from 0 to 1. */
  ready: number;
  /** Seconds since the last blow or shot. */
  ago: number;
  /** What hangs on it stays behind when it turns or stops. */
  lags: number;
  nods: number;
}
type Part = Partial<Omit<Pose, "feet" | "climb" | "bank">>;

const MANNERS: Readonly<Record<Kind, (now: State) => Part>> = {
  // It winds like a centipede, and saws at what it has a hold on.
  latcher: ({ seconds, wave, run, ago, lags }) => {
    const wide = 0.05 + 0.1 * run;
    const bites = step(0, 0.15, ago) * (1 - step(0.7 * BITES_SECONDS, BITES_SECONDS, ago));
    // It may never have bitten, and then that was for ever ago.
    const saws = bites > 0 ? bites * Math.sin(ago * 24) : 0;
    return {
      yaw: wide * Math.sin(wave) + 0.06 * saws,
      look: -0.9 * wide * Math.sin(wave) + 0.16 * saws,
      nod: 0.04 * Math.sin(seconds * 1.7) + 0.3 * bites,
      pitch: 0.1 * bites,
      ahead: 0.07 * bites + 0.05 * saws,
      tail: Array.from({ length: TAIL_BONES }, (_, k) => ({
        up: 0.04 * Math.sin(seconds * 1.3 - k) + 0.1 * bites,
        aside: 2.6 * wide * Math.sin(wave - 0.9 * (k + 1)) + lags,
      })),
    };
  },
  // Its quills lie back while it runs, and snap forward to let some of them go.
  quillback: ({ seconds, run, ready, ago, nods }) => {
    const shoots = pulse(ago, SHOOTS_SECONDS);
    const raised = ready * (1 - 0.6 * run);
    return {
      lean:
        -0.3 * run * (1 - ready) + 0.32 * raised + 0.4 * shoots + 0.02 * Math.sin(seconds * 2.3),
      pitch: 0.07 * run - 0.05 * raised + 0.12 * shoots + nods,
      up: -0.05 * raised - 0.06 * shoots,
      swell: 1 + 0.05 * raised,
    };
  },
  // The sack breathes, wobbles behind the legs, and gets ready to burst.
  burster: ({ seconds, run, ready, lags, nods }) => {
    const trembles = ready * Math.sin(seconds * 31) * 0.02;
    return {
      swell: 1 + 0.03 * Math.sin(seconds * 2.4) * (1 - ready) + 0.14 * ready + trembles,
      sway: lags,
      lean: 1.6 * nods,
      nod: 0.1 * Math.sin(seconds * 1.1) - 0.12 * run,
      look: 0.14 * Math.sin(seconds * 0.7) * (1 - run),
      pitch: 0.05 * run,
    };
  },
};

/** How each lies there: which way it rolls at most, and what becomes of its parts. */
const LIES: Readonly<Record<Kind, { roll: number; part: Part }>> = {
  latcher: {
    roll: 0.5,
    part: { nod: 0.25, tail: [0.1, 0.3, 0.5, 0.6].map((aside) => ({ up: 0, aside })) },
  },
  quillback: { roll: 0.35, part: { lean: -0.35 } },
  // Most of what was in it runs out.
  burster: { roll: 0.3, part: { swell: 0.62, lean: 0.15, nod: 0.4 } },
};

export class BeastActor implements Actor<Pose> {
  readonly #id: number;
  readonly #kind: Kind;
  readonly #beast: Beast;
  readonly #gait: Gait;
  #heading: number | undefined;
  #slope: Slope | undefined;
  #seconds: number;
  #wave: number;
  #speed = 0;
  #ready = 0;
  #ago = Number.POSITIVE_INFINITY;
  readonly #lags = new Spring(70, 7);
  readonly #nods = new Spring(80, 9);

  constructor(id: number, kind: Kind) {
    this.#id = id;
    this.#kind = kind;
    this.#beast = BEASTS[kind];
    this.#gait = new Gait(id, this.#beast.build);
    this.#seconds = id * 1.73;
    this.#wave = id * 1.31;
  }

  get doing(): "walk" | "stand" | "strike" {
    if (this.#ago < (this.#kind === "latcher" ? BITES_SECONDS : SHOOTS_SECONDS)) return "strike";
    return this.#gait.walks ? "walk" : "stand";
  }

  fire(_bearing = 0, _struck?: Struck): void {
    this.#ago = 0;
  }

  advance(moved: number, around: Situation, seconds: number): void {
    if (seconds <= 0) return;
    const { heading, went, ground, prey } = around;
    const before = this.#heading ?? heading;
    this.#heading = heading;
    this.#seconds += seconds;
    this.#ago += seconds;
    const [sin, cos] = [Math.sin(before), Math.cos(before)];
    const [x, z] = went ? [went.x, went.z] : [moved * sin, -moved * cos];
    const [ahead, by] = [x * sin - z * cos, heading - before];
    const turned = by - TURN * Math.round(by / TURN);
    this.#gait.advance({ right: x * cos + z * sin, ahead, turned }, seconds);
    const speed = limit(14, ahead / seconds);
    const faster = (speed - this.#speed) * Math.min(1, 9 * seconds);
    this.#speed += faster;
    this.#wave += seconds * (1.6 + 2.1 * Math.abs(this.#speed));
    this.#lags.push(-1.6 * turned);
    this.#lags.advance(seconds);
    this.#nods.push(-0.16 * faster);
    this.#nods.advance(seconds);

    const near = this.#kind === "burster" ? SWELLS_M : RAISES_M;
    const ready = prey !== undefined && prey < near;
    const change = ready ? READY_RATE * seconds : -CALM_RATE * seconds;
    this.#ready = Math.min(1, Math.max(0, this.#ready + change));

    const { climb, bank } = incline(ground, FEELS_M);
    const now = this.#slope ?? { climb: climb * TILTS, bank: bank * TILTS };
    const part = Math.min(1, seconds * TILT_RATE);
    this.#slope = {
      climb: now.climb + (climb * TILTS - now.climb) * part,
      bank: now.bank + (bank * TILTS - now.bank) * part,
    };
  }

  pose(): Pose {
    const { climb, bank } = this.#slope ?? { climb: 0, bank: 0 };
    const { feet } = this.#gait;
    const { belly, build } = this.#beast;
    const run = step(0, RUNS, Math.abs(this.#speed));
    const high = build.high[1];
    const lift = (leg: number) => (feet[leg]?.lift ?? 0) / high;
    // It hangs down on the side of a foot that is in the air, and springs off the ground in a run.
    const over = limit(1, lift(0) + lift(2) - lift(1) - lift(3));
    const nose = limit(1, lift(2) + lift(3) - lift(0) - lift(1));
    const springs = (lift(0) + lift(1) + lift(2) + lift(3)) / 4;
    const breath = Math.sin(this.#seconds * 2.1) * (1 - run);
    const own = MANNERS[this.#kind]({
      ...{ seconds: this.#seconds, wave: this.#wave, run, ready: step(0, 1, this.#ready) },
      ...{ ago: this.#ago, lags: limit(0.35, this.#lags.at), nods: limit(0.3, this.#nods.at) },
    });
    return {
      ...CALM,
      ...own,
      up: belly * (0.012 * breath - 0.07 + 0.12 * run * springs) + (own.up ?? 0),
      side: -0.03 * belly * over,
      pitch: 0.04 * nose + (own.pitch ?? 0),
      roll: -0.05 * over,
      climb,
      bank,
      feet: feet.map(({ right, ahead, lift, turn }) => ({ right, ahead, lift, turn })),
    };
  }

  /** Its legs give way, and it comes to lie on its belly or a little on one side. */
  die({ ground }: Situation): (age: number) => Pose {
    const from = this.pose();
    const { belly, build } = this.#beast;
    const { roll, part } = LIES[this.#kind];
    const hand = this.#id % 2 === 0 ? 1 : -1;
    const leans = hand * roll * (0.4 + 0.3 * (this.#id % 3));
    const lies: Pose = {
      ...CALM,
      ...part,
      // The dead do not hang over an edge.
      ...incline(ground, FEELS_M, false),
      up: -belly * 0.92,
      roll: leans,
      yaw: from.yaw,
      tail: (part.tail ?? CALM.tail).map(({ up, aside }) => ({ up, aside: hand * aside })),
      feet: build.homes.map(({ right, ahead }, leg) => {
        const out = 1.12 + 0.1 * ((this.#id + leg) % 3);
        return { right: right * out, ahead: ahead * out, lift: 0, turn: 0 };
      }),
    };
    return (age) => {
      if (age <= 0) return from;
      const pose = mix(from, lies, Math.min(1, age / FALLS_SECONDS) ** 2);
      const t = Math.min(1, Math.max(0, (age - FALLS_SECONDS) / ROCKS_SECONDS));
      return { ...pose, up: pose.up + 0.06 * belly * Math.sin(Math.PI * t) * (1 - t) };
    };
  }
}

/** Standing still on level ground, with its feet left out. */
const CALM: Omit<Pose, "feet"> = {
  ...{ up: 0, side: 0, ahead: 0, pitch: 0, yaw: 0, roll: 0, climb: 0, bank: 0 },
  ...{ nod: 0, look: 0, lean: 0, sway: 0, swell: 1 },
  tail: Array.from({ length: TAIL_BONES }, () => ({ up: 0, aside: 0 })),
};
