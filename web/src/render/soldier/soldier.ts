/** What one soldier is seen doing. It follows from what the simulation says. */

import type { Actor, Situation } from "../figures.ts";
import * as moves from "./moves.ts";
import { mix, type Pose } from "./pose.ts";
import type { Rig } from "./rig.ts";

type Doing = "stand" | "aim" | "run" | "duck" | "kneel" | "huddle" | "prone" | "crawl" | "dig";

/**
 * Faster than the first, in metres per second, they take steps, and slower than
 * the second they stop. In between they go on with what they were doing.
 */
const [SETS_OFF, STOPS] = [0.6, 0.35];
/** Nobody is this fast. They were put somewhere else. */
const MOST_SPEED = 15;
/** How long someone keeps aiming after a shot. */
const AIMING_SECONDS = 3;

/** How long it takes to do something else. */
const CHANGE_SECONDS = 0.45;
const AIM_SECONDS = 0.15;
/** Down to the ground or up again, by way of the knees. */
const LIE_SECONDS = 0.75;
/** How fast the weapon goes from one target to the next, in radians per second. */
const SWING_RATE = 8;

/** How they fall where there is room. */
const WAYS = ["forward", "back", "side"] as const;

const TURN = 2 * Math.PI;

const smooth = (t: number): number => t * t * t * (t * (6 * t - 15) + 10);
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));
const liesDown = (pose: Pose): boolean => pose.pitch > 1;

export class Soldier implements Actor<Pose> {
  readonly #id: number;
  readonly #rig: Rig;
  readonly #manner: moves.Manner;
  #doing: Doing = "stand";
  /** Seconds since it began doing that, and how long the change takes. */
  #since = Number.POSITIVE_INFINITY;
  #change = 0;
  /** The pose it had when it began. Nothing if nobody saw it. */
  #before: Pose | undefined;
  #now: Pose | undefined;
  #speed = 0;
  #moving = false;
  /** Pairs of steps taken. */
  #phase: number;
  #seconds: number;
  readonly #shot = { ...moves.NO_SHOT };
  #wasAiming = false;
  /** Where the last target was, in the same terms as the heading. */
  #target = 0;

  constructor(id: number, rig: Rig, manner: moves.Manner) {
    this.#id = id;
    this.#rig = rig;
    this.#manner = manner;
    // Nobody marches in time, or breathes in time either.
    this.#phase = id * 0.37;
    this.#seconds = id * 1.37;
  }

  get doing(): Doing {
    return this.#doing;
  }

  fire(bearing: number): void {
    this.#target = bearing;
    this.#shot.ago = 0;
  }

  advance(moved: number, around: Situation, seconds: number): void {
    if (seconds <= 0) return;
    const last = this.#now;
    this.#now = undefined;
    this.#seconds += seconds;
    this.#since += seconds;

    const speed = Math.abs(moved) / seconds;
    const known = speed < MOST_SPEED;
    this.#speed += ((known ? speed : 0) - this.#speed) * Math.min(1, seconds * 14);
    this.#moving = this.#speed > (this.#moving ? STOPS : SETS_OFF);

    const shot = this.#shot;
    const aimed = shot.ago < AIMING_SECONDS;
    const off = this.#target - around.heading;
    const side = off - TURN * Math.round(off / TURN);
    // Whoever only now raises the weapon does so in the right direction.
    if (shot.ago === 0 && !this.#wasAiming) shot.side = side;
    else shot.side += limit(SWING_RATE * seconds, side - shot.side);
    this.#wasAiming = aimed;
    shot.ago += seconds;

    const doing = this.#choose(around, aimed);
    if (doing !== this.#doing) {
      this.#doing = doing;
      this.#before = last;
      this.#since = seconds;
      const down = doing === "prone" || doing === "crawl";
      const lies = last !== undefined && down !== liesDown(last);
      this.#change = lies ? LIE_SECONDS : doing === "aim" ? AIM_SECONDS : CHANGE_SECONDS;
    }
    if (known) {
      const stride = doing === "crawl" ? moves.CRAWL_STRIDE : moves.strideAt(this.#speed);
      this.#phase += moved / stride;
    }
  }

  #choose({ suppressed, pinned, working, dugIn }: Situation, aimed: boolean): Doing {
    if (pinned && !dugIn) return this.#moving ? "crawl" : "prone";
    if (this.#moving) return suppressed || pinned ? "duck" : "run";
    if (pinned) return "huddle";
    if (working && this.#manner.digs) return "dig";
    if (suppressed) return "kneel";
    return aimed ? "aim" : "stand";
  }

  pose(): Pose {
    this.#now ??= this.#blend(this.#goal());
    return this.#now;
  }

  #goal(): Pose {
    const [rig, manner, shot] = [this.#rig, this.#manner, this.#shot];
    const [phase, speed, seconds] = [this.#phase, this.#speed, this.#seconds];
    const moment = { shot, seconds };
    switch (this.#doing) {
      case "run":
        return moves.run(rig, manner, phase, speed, shot);
      case "duck":
        return moves.duck(rig, manner, phase, speed, shot);
      case "stand":
        return moves.stand(rig, manner, seconds);
      case "aim":
        return moves.aim(rig, manner, moment);
      case "kneel":
        return moves.kneel(rig, manner, moment);
      case "huddle":
        return moves.huddle(rig, manner, seconds);
      case "prone":
        return moves.prone(rig, manner, moment);
      case "crawl":
        return moves.crawl(rig, manner, phase);
      case "dig":
        return moves.dig(rig, seconds);
    }
  }

  die({ dugIn }: Situation): (age: number) => Pose {
    const from = this.pose();
    // In a trench there is no room to stretch out. They slump down instead.
    const way = dugIn ? "slump" : (WAYS[this.#id % WAYS.length] ?? "back");
    return (age) => moves.fall(this.#rig, this.#manner, from, way, age);
  }

  /** Part of the way from what it did before. */
  #blend(goal: Pose): Pose {
    const before = this.#before;
    if (!before || this.#since >= this.#change) return goal;
    const t = this.#since / this.#change;
    if (liesDown(before) === liesDown(goal)) return mix(before, goal, smooth(t));
    const knees = moves.kneel(this.#rig, this.#manner, { shot: moves.NO_SHOT, seconds: 0 });
    if (t < 0.5) return mix(before, knees, smooth(2 * t));
    return mix(knees, goal, smooth(2 * t - 1));
  }
}
