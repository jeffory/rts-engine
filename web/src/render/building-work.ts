/** What goes on in a building, for the parts that move while it stands. */

/** What the player knows of it. Of others one cannot tell. */
export interface Task {
  /** Somebody is trained or something is made there. */
  busy: boolean;
  /** Seconds until that is done. */
  left: number;
  /** It is too badly damaged for anything to run, or not finished yet. */
  broken: boolean;
}

export const IDLE: Task = { busy: false, left: 0, broken: false };
export const BROKEN: Task = { ...IDLE, broken: true };

/** Each second, how much faster or slower the machines get. */
const EASES = 0.7;
/** How fast a gun turns, in radians per second. Its first shots come at once. */
const FACES = 5;
const TURN = 2 * Math.PI;
/** How long the cage is under way, and how long it waits when somebody has come out. */
const [LIFTS_SECONDS, STAYS_SECONDS] = [1.8, 1.6];

export class Work {
  /** Of the battle. */
  seconds = 0;
  /** Seconds that the machines have run, and how fast they do now: from 0 to 1. */
  worked = 0;
  pace = 0;
  /** Seconds that it has not been broken, for what always turns. */
  turned = 0;
  #turns = 1;
  /** Where the cage is: 1 is up, and 0 is out of sight. */
  lift = 1;
  /** Where its gun points, in radians to the right of its front. */
  facing = 0;
  #aims = 0;
  /** Since the last one came out. */
  #since = Number.POSITIVE_INFINITY;

  /** Somebody new has come out. */
  arrived(): void {
    this.#since = 0;
  }

  /** It shoots there, in radians to the right of its front. */
  aim(bearing: number): void {
    this.#aims = bearing;
  }

  advance(task: Task, seconds: number): void {
    this.seconds += seconds;
    this.#since += seconds;
    this.pace = toward(this.pace, task.busy && !task.broken ? 1 : 0, EASES * seconds);
    this.worked += this.pace * seconds;
    this.#turns = toward(this.#turns, task.broken ? 0 : 1, EASES * seconds);
    this.turned += this.#turns * seconds;
    if (task.broken) return;
    const off = this.#aims - this.facing;
    this.facing += toward(0, off - TURN * Math.round(off / TURN), FACES * seconds);
    // It is up in time for whoever comes next, and then goes down for the one after.
    const fetches = task.busy && task.left > LIFTS_SECONDS + 0.3 && this.#since > STAYS_SECONDS;
    this.lift = toward(this.lift, fetches ? 0 : 1, seconds / LIFTS_SECONDS);
  }
}

const toward = (from: number, to: number, most: number): number =>
  from + Math.sign(to - from) * Math.min(Math.abs(to - from), most);
