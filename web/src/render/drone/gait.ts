/**
 * Where the drone puts its feet. A foot that is down stays exactly where it is
 * in the world, whatever the body does above it: go, turn, or be pushed. All
 * numbers are as seen from the body, to the right of its middle and ahead of it.
 */

import { HOMES } from "./rig.ts";

export interface Foot {
  right: number;
  ahead: number;
  /** Above the ground. */
  lift: number;
  /** To the right, against the body. */
  turn: number;
}

/** What the body has done since the last frame, in metres and in radians. */
export interface Went {
  right: number;
  ahead: number;
  turned: number;
}

interface Leg extends Foot {
  planted: boolean;
  /** Where the step began, which stays in place like the feet that are down. */
  from: Foot;
  /** How much of the step is done, from 0 to 1. */
  done: number;
  /** Whether it goes by the round of all legs, and not because it was left behind. */
  inTurn: boolean;
}

/** Nothing is this fast, in metres per second. It was put somewhere else. */
const MOST_SPEED = 15;
/** The feet go this fast around the middle, for each radian per second. */
const ROUND_M = 0.57;
/** It walks once it is faster than the first, and stands once it is slower than the second. */
const [SETS_OFF, STOPS] = [0.3, 0.12];
/** At the first speed it walks, with one foot in the air. At the second it trots, with two. */
const [WALKS, TROTS] = [0.7, 2.2];
/** How far the body goes over a foot while that is down. More, and the legs do not reach. */
const [TREAD_M, FURTHEST_M] = [0.42, 0.29];
/** How much of the time a foot is down. */
const [DOWN_WALKING, DOWN_TROTTING] = [0.8, 0.52];
/** Where in the round each leg is, at a walk. Its trot is this with the front legs swapped. */
const TURNS = [0.25, 0.75, 0, 0.5] as const;
/** How high it lifts its feet. */
const [LOW_M, HIGH_M] = [0.075, 0.115];
/** How long a step takes if it does not go anywhere, and how far off a foot may then be. */
const [STEP_SECONDS, OFF_M, OFF_TURN] = [0.3, 0.05, 0.18];
/** No step is over sooner because it has to catch up. */
const QUICKEST_SECONDS = 0.085;
/** How fast it gets used to a new speed, per second. */
const NOTICES = 14;

const smooth = (t: number): number => t * t * (3 - 2 * t);
const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;

export class Gait {
  readonly #legs: Leg[] = HOMES.map((home) => {
    const foot = { ...home, lift: 0, turn: 0 };
    return { ...foot, planted: true, from: { ...foot }, done: 1, inTurn: false };
  });
  /** Rounds of its legs. */
  #phase: number;
  /** Metres per second and radians per second, a little behind. */
  readonly #speed: Went = { right: 0, ahead: 0, turned: 0 };
  #walks = false;

  constructor(id: number) {
    // No two of them walk in step.
    this.#phase = id * 0.37;
  }

  /** Front left, front right, hind left, hind right. */
  get feet(): readonly Readonly<Foot & { planted: boolean }>[] {
    return this.#legs;
  }

  get walks(): boolean {
    return this.#walks;
  }

  /** In metres per second, with what it takes to turn. */
  get pace(): number {
    const { right, ahead, turned } = this.#speed;
    return Math.hypot(right, ahead) + Math.abs(turned) * ROUND_M;
  }

  advance(went: Went, seconds: number): void {
    if (seconds <= 0) return;
    if (Math.hypot(went.right, went.ahead) > MOST_SPEED * seconds) {
      this.#reset();
      return;
    }
    for (const leg of this.#legs) {
      stay(leg, went);
      stay(leg.from, went);
    }
    const speed = this.#speed;
    const share = Math.min(1, NOTICES * seconds);
    for (const key of ["right", "ahead", "turned"] as const) {
      speed[key] += (went[key] / seconds - speed[key]) * share;
    }
    const walked = this.#walks;
    this.#walks = this.pace > (walked ? STOPS : SETS_OFF);
    if (this.#walks) this.#walk(went, walked, seconds);
    else this.#gather(seconds);
  }

  #reset(): void {
    this.#legs.forEach((leg, i) => {
      Object.assign(leg, HOMES[i], { lift: 0, turn: 0, planted: true, done: 1 });
    });
    Object.assign(this.#speed, { right: 0, ahead: 0, turned: 0 });
    this.#walks = false;
  }

  #walk(went: Went, walked: boolean, seconds: number): void {
    const { pace } = this;
    const hurry = smooth(Math.min(1, Math.max(0, (pace - WALKS) / (TROTS - WALKS))));
    const down = lerp(DOWN_WALKING, DOWN_TROTTING, hurry);
    const round = TREAD_M / down;
    const air = round - TREAD_M;
    // Not by the pace, which is a little behind.
    const gone = Math.hypot(went.right, went.ahead) + Math.abs(went.turned) * ROUND_M;
    const ways = this.#legs.map((_, i) => this.#wayAt(i, pace));
    const behind = this.#legs.map((leg, i) => {
      const [way, home] = [ways[i] ?? { right: 0, ahead: 0 }, HOMES[i] ?? leg];
      return (home.right - leg.right) * way.right + (home.ahead - leg.ahead) * way.ahead;
    });
    // Whoever sets off has all feet below the body, and none ahead already. The
    // first steps have to be quicker, or else the feet that wait are left behind.
    const last = Math.max(...behind.filter((_, i) => this.#legs[i]?.planted));
    const quickest = Math.max(1, (air * seconds) / (gone * QUICKEST_SECONDS));
    const rush = Math.min(quickest, 1 + Math.max(0, (last - TREAD_M / 2 - gone) / 0.02));
    // The step of a leg begins whenever this comes to a whole number.
    const turn = (i: number) => this.#phase + (TURNS[i] ?? 0) + (i < 2 ? 0.25 * hurry : 0);
    if (!walked) this.#phase = -(TURNS[2] ?? 0) - 1e-6;
    const before = this.#legs.map((_, i) => Math.floor(turn(i)));
    this.#phase += (rush * gone) / round;

    this.#legs.forEach((leg, i) => {
      const now = turn(i);
      if (leg.planted) {
        // Not if it has just caught up by itself.
        const due = Math.floor(now) > (before[i] ?? 0) && (behind[i] ?? 0) > -TREAD_M / 4;
        const others = this.#legs.filter(({ planted }) => !planted).length;
        if (!due && ((behind[i] ?? 0) < FURTHEST_M || others > 1)) return;
        begin(leg);
        leg.inTurn = due;
      }
      const part = (now - Math.floor(now)) / (1 - down);
      leg.done = leg.inTurn
        ? Math.max(leg.done, Math.min(1, part))
        : Math.min(1, leg.done + Math.max((rush * gone) / air, seconds / STEP_SECONDS));
      // It comes down ahead of the hip by half of what the body then goes over
      // it, and until then the body goes on.
      const [way, home] = [ways[i] ?? { right: 0, ahead: 0 }, HOMES[i] ?? leg];
      const ahead = TREAD_M / 2 + air * (1 - leg.done);
      const spot = { right: home.right + way.right * ahead, ahead: home.ahead + way.ahead * ahead };
      swing(leg, spot, lerp(LOW_M, HIGH_M, hurry));
    });
  }

  /** Which way the ground goes by below a leg, backwards. As long as it is fast. */
  #wayAt(i: number, pace: number): { right: number; ahead: number } {
    const { right, ahead, turned } = this.#speed;
    const home = HOMES[i] ?? { right: 0, ahead: 0 };
    return {
      right: (right + turned * home.ahead) / pace,
      ahead: (ahead - turned * home.right) / pace,
    };
  }

  /** Brings the feet back below the body, one after the other. */
  #gather(seconds: number): void {
    const off = (leg: Leg, i: number) => {
      const home = HOMES[i] ?? leg;
      const far = Math.hypot(leg.right - home.right, leg.ahead - home.ahead) / OFF_M;
      return leg.planted ? Math.max(far, Math.abs(leg.turn) / OFF_TURN) : 0;
    };
    if (this.#legs.every(({ planted }) => planted)) {
      const all = this.#legs.map(off);
      const worst = all.indexOf(Math.max(...all));
      const leg = this.#legs[worst];
      if (leg && (all[worst] ?? 0) > 1) begin(leg);
    }
    this.#legs.forEach((leg, i) => {
      if (leg.planted) return;
      leg.done = Math.min(1, leg.done + seconds / STEP_SECONDS);
      swing(leg, HOMES[i] ?? leg, LOW_M);
    });
  }
}

/** What is on the ground goes back as the body goes ahead. */
function stay(foot: Foot, { right, ahead, turned }: Went): void {
  const [x, y] = [foot.right - right, foot.ahead - ahead];
  const [sin, cos] = [Math.sin(turned), Math.cos(turned)];
  foot.right = x * cos - y * sin;
  foot.ahead = x * sin + y * cos;
  foot.turn -= turned;
}

function begin(leg: Leg): void {
  leg.planted = false;
  leg.inTurn = false;
  leg.done = 0;
  const { right, ahead, turn } = leg;
  leg.from = { right, ahead, turn, lift: 0 };
}

/** Moves a foot in the air on to where it will come down. Both ends stay where they are. */
function swing(leg: Leg, to: { right: number; ahead: number }, high: number): void {
  const t = smooth(leg.done);
  leg.right = lerp(leg.from.right, to.right, t);
  leg.ahead = lerp(leg.from.ahead, to.ahead, t);
  leg.turn = lerp(leg.from.turn, 0, t);
  leg.planted = leg.done >= 1;
  leg.lift = leg.planted ? 0 : high * Math.sin(Math.PI * leg.done);
}
