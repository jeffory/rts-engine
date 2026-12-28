/**
 * Where something heavy puts its feet. A foot that is down stays exactly where
 * it is in the world, whatever the body does above it: go, turn, or be pushed.
 * All numbers are as seen from the body, to the right of its middle and ahead
 * of it, in metres.
 */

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

/** Two numbers, at a walk and at a trot. */
type Hurry = readonly [walking: number, trotting: number];

/** What a body is like that walks. */
export interface Build {
  /** Where the feet belong. */
  homes: readonly { readonly right: number; readonly ahead: number }[];
  /** Where in the round each leg is. One of them is the first, at 0. */
  turns: readonly Hurry[];
  /** How far the body goes over a foot while that is down. */
  tread: Hurry;
  /** A foot further behind than this is lifted at once, as the leg reaches no further. */
  furthest: number;
  /** As many are in the air at most, unless it is their turn. */
  mostUp: number;
  /** How much of the time a foot is down. */
  down: Hurry;
  /** How high it lifts its feet. */
  high: Hurry;
  /** Below 1 a foot is highest early in its step, and above 1 it comes down fast. */
  stamps: number;
  /** At the first speed it walks, and at the second it trots, in metres per second. */
  paces: Hurry;
  /** It walks once it is faster than the first, and stands once it is slower than the second. */
  sets: readonly [off: number, down: number];
  /** The feet go this fast around the middle, for each radian per second. */
  round: number;
  /** How long a step takes if it does not go anywhere, and how far off a foot may then be. */
  step: { seconds: number; off: number; turn: number };
  /** No step is over sooner because it has to catch up. */
  quickest: number;
}

interface Leg extends Foot {
  planted: boolean;
  /** Where the step began, which stays in place like the feet that are down. */
  from: Foot;
  /** How much of the step is done, from 0 to 1. */
  done: number;
  /** Whether it goes by the round of all legs, and not because it was left behind. */
  inTurn: boolean;
  /** How high this step is. */
  high: number;
  /** Where it comes down, if that is settled. It stays in place like where the step began. */
  lands: Foot | undefined;
}

/** Nothing is this fast, in metres per second. It was put somewhere else. */
const MOST_SPEED = 15;
/** A longer frame than this counts as several, or else the feet are left behind. */
const [LONGEST_SECONDS, MOST_PARTS] = [0.04, 40];
/** From this much of a step on, a foot no longer goes anywhere else. */
const LATE = 0.9;
/** How fast it gets used to a new speed, per second. */
const NOTICES = 14;

const smooth = (t: number): number => t * t * (3 - 2 * t);
const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;

export class Gait {
  readonly #build: Build;
  readonly #legs: Leg[];
  /** Rounds of its legs. */
  #phase: number;
  /** Metres per second and radians per second, a little behind. */
  readonly #speed: Went = { right: 0, ahead: 0, turned: 0 };
  #walks = false;

  constructor(id: number, build: Build) {
    this.#build = build;
    this.#legs = build.homes.map(({ right, ahead }) => {
      const foot = { right, ahead, lift: 0, turn: 0 };
      return {
        ...foot,
        planted: true,
        from: { ...foot },
        done: 1,
        inTurn: false,
        high: 0,
        lands: undefined,
      };
    });
    // No two of them walk in step.
    this.#phase = id * 0.37;
  }

  /** In the order of `homes`. */
  get feet(): readonly Readonly<Foot & { planted: boolean }>[] {
    return this.#legs;
  }

  get walks(): boolean {
    return this.#walks;
  }

  /** In metres per second, with what it takes to turn. */
  get pace(): number {
    const { right, ahead, turned } = this.#speed;
    return Math.hypot(right, ahead) + Math.abs(turned) * this.#build.round;
  }

  advance(went: Went, seconds: number): void {
    if (seconds <= 0) return;
    if (Math.hypot(went.right, went.ahead) > MOST_SPEED * seconds) {
      this.#reset();
      return;
    }
    const parts = Math.min(MOST_PARTS, Math.ceil(seconds / LONGEST_SECONDS));
    const part = {
      right: went.right / parts,
      ahead: went.ahead / parts,
      turned: went.turned / parts,
    };
    for (let i = 0; i < parts; i++) this.#go(part, seconds / parts);
  }

  #go(went: Went, seconds: number): void {
    for (const leg of this.#legs) {
      stay(leg, went);
      stay(leg.from, went);
      if (leg.lands) stay(leg.lands, went);
    }
    const speed = this.#speed;
    const share = Math.min(1, NOTICES * seconds);
    for (const key of ["right", "ahead", "turned"] as const) {
      speed[key] += (went[key] / seconds - speed[key]) * share;
    }
    const walked = this.#walks;
    this.#walks = this.pace > this.#build.sets[walked ? 1 : 0];
    if (this.#walks) this.#walk(went, walked, seconds);
    else this.#gather(walked, seconds);
  }

  #reset(): void {
    this.#legs.forEach((leg, i) => {
      const { right, ahead } = this.#home(i);
      Object.assign(leg, { right, ahead, lift: 0, turn: 0, planted: true, done: 1 });
    });
    Object.assign(this.#speed, { right: 0, ahead: 0, turned: 0 });
    this.#walks = false;
  }

  #walk(went: Went, walked: boolean, seconds: number): void {
    const { pace } = this;
    const { furthest, quickest: soonest, paces, turns, mostUp, step } = this.#build;
    const [walks, trots] = paces;
    const hurry = smooth(Math.min(1, Math.max(0, (pace - walks) / (trots - walks))));
    const at = ([walking, trotting]: Hurry) => lerp(walking, trotting, hurry);
    const [down, tread] = [at(this.#build.down), at(this.#build.tread)];
    const round = tread / down;
    const air = round - tread;
    // Not by the pace, which is a little behind.
    const gone = Math.hypot(went.right, went.ahead) + Math.abs(went.turned) * this.#build.round;
    const ways = this.#legs.map((_, i) => this.#wayAt(i, pace));
    const behind = this.#legs.map((leg, i) => {
      const [way, home] = [ways[i] ?? { right: 0, ahead: 0 }, this.#home(i)];
      return (home.right - leg.right) * way.right + (home.ahead - leg.ahead) * way.ahead;
    });
    // Whoever sets off has all feet below the body, and none ahead already. The
    // first steps have to be quicker, or else the feet that wait are left behind.
    const last = Math.max(...behind.filter((_, i) => this.#legs[i]?.planted));
    const quickest = Math.max(1, (air * seconds) / (gone * soonest));
    const rush = Math.min(quickest, 1 + Math.max(0, (last - tread / 2 - gone) / (tread / 21)));
    // The step of a leg begins whenever this comes to a whole number.
    const turn = (i: number) => this.#phase + at(turns[i] ?? [0, 0]);
    if (!walked) this.#phase = -1e-6;
    const before = this.#legs.map((_, i) => Math.floor(turn(i)));
    this.#phase += (rush * gone) / round;

    this.#legs.forEach((leg, i) => {
      const now = turn(i);
      if (leg.planted) {
        // Not if it has just caught up by itself.
        const due = Math.floor(now) > (before[i] ?? 0) && (behind[i] ?? 0) > -tread / 4;
        const others = this.#legs.filter(({ planted }) => !planted).length;
        if (!due && ((behind[i] ?? 0) < furthest || others >= mostUp)) return;
        begin(leg, at(this.#build.high));
        leg.inTurn = due;
      }
      const part = (now - Math.floor(now)) / (1 - down);
      leg.done = leg.inTurn
        ? // The round changes with the speed, and no foot is to jump because of that.
          Math.max(leg.done, Math.min(1, part, leg.done + seconds / soonest))
        : Math.min(1, leg.done + Math.max((rush * gone) / air, seconds / step.seconds));
      // It comes down ahead of the hip by half of what the body then goes over
      // it, and until then the body goes on.
      const [way, home] = [ways[i] ?? { right: 0, ahead: 0 }, this.#home(i)];
      const ahead = tread / 2 + air * (1 - leg.done);
      const spot = { right: home.right + way.right * ahead, ahead: home.ahead + way.ahead * ahead };
      if (!walked && !leg.planted) turnTo(leg, spot);
      swing(leg, spot, this.#build.stamps);
    });
  }

  #home(i: number): { readonly right: number; readonly ahead: number } {
    return this.#build.homes[i] ?? { right: 0, ahead: 0 };
  }

  /** Which way the ground goes by below a leg, backwards. As long as it is fast. */
  #wayAt(i: number, pace: number): { right: number; ahead: number } {
    const { right, ahead, turned } = this.#speed;
    const home = this.#home(i);
    return {
      right: (right + turned * home.ahead) / pace,
      ahead: (ahead - turned * home.right) / pace,
    };
  }

  /** Brings the feet back below the body, one after the other. */
  #gather(walked: boolean, seconds: number): void {
    const { step, high, stamps } = this.#build;
    const off = (leg: Leg, i: number) => {
      const home = this.#home(i);
      const far = Math.hypot(leg.right - home.right, leg.ahead - home.ahead) / step.off;
      return leg.planted ? Math.max(far, Math.abs(leg.turn) / step.turn) : 0;
    };
    if (this.#legs.every(({ planted }) => planted)) {
      const all = this.#legs.map(off);
      const worst = all.indexOf(Math.max(...all));
      const leg = this.#legs[worst];
      if (leg && (all[worst] ?? 0) > 1) begin(leg, high[0]);
    }
    this.#legs.forEach((leg, i) => {
      if (leg.planted) return;
      if (walked) turnTo(leg, this.#home(i));
      leg.done = Math.min(1, leg.done + seconds / step.seconds);
      swing(leg, this.#home(i), stamps);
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

function begin(leg: Leg, high: number): void {
  leg.planted = false;
  leg.lands = undefined;
  leg.high = high;
  leg.inTurn = false;
  leg.done = 0;
  const { right, ahead, turn } = leg;
  leg.from = { right, ahead, turn, lift: 0 };
}

/** Has a foot in the air go somewhere else, without a jump. If it is late for that, it comes down. */
function turnTo(leg: Leg, to: { right: number; ahead: number }): void {
  const { right, ahead, lift, turn } = leg;
  if (leg.done > LATE) {
    leg.lands = { right, ahead, lift, turn };
    leg.from = { ...leg.lands };
    return;
  }
  const t = smooth(leg.done);
  leg.from.right = (leg.right - to.right * t) / (1 - t);
  leg.from.ahead = (leg.ahead - to.ahead * t) / (1 - t);
}

/** Moves a foot in the air on to where it will come down. Both ends stay where they are. */
function swing(leg: Leg, goal: { right: number; ahead: number }, stamps: number): void {
  const t = smooth(leg.done);
  const to = leg.lands ?? goal;
  leg.right = lerp(leg.from.right, to.right, t);
  leg.ahead = lerp(leg.from.ahead, to.ahead, t);
  leg.turn = lerp(leg.from.turn, leg.lands?.turn ?? 0, t);
  leg.planted = leg.done >= 1;
  leg.lift = leg.planted ? 0 : leg.high * Math.sin(Math.PI * leg.done ** stamps);
}
