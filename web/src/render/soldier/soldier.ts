/** What one soldier is seen doing. It follows from what the simulation says. */

import { Gun } from "../../sim/snapshot.ts";
import type { Actor, Ledge, Situation } from "../figures.ts";
import * as ledgeMoves from "./ledge-moves.ts";
import * as moves from "./moves.ts";
import { mix, type Pose } from "./pose.ts";
import type { Rig } from "./rig.ts";

type OnLedge = "climb" | "watch" | "brace" | "blind" | "hide";
type Doing =
  | "stand"
  | "aim"
  | "run"
  | "duck"
  | "kneel"
  | "huddle"
  | "prone"
  | "crawl"
  | "dig"
  /** Sets a gun up or packs it up. */
  | "mount"
  | "ready"
  | OnLedge;
/** How they hide on the ledge: on their feet, or sitting there with the legs over the side or not. */
type Hiding = "crouch" | "sit" | "along";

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
/** From below the edge of a trench up to it. */
const UP_SECONDS = 0.25;
/** How fast they turn to the wall or away from it: at most, and for each radian left. */
const [TURN_RATE, TURN_SHARE] = [6, 9];
/** How far from the wall they may look when they get up there. */
const FACES_WALL = 0.5;
/** How far whoever shoots without looking turns away from the target. */
const ASIDE = 0.8;
/** How fast the weapon goes from one target to the next, in radians per second. */
const SWING_RATE = 8;

/** How they fall where there is room. */
const WAYS = ["forward", "back", "side"] as const;

const TURN = 2 * Math.PI;

const smooth = (t: number): number => t * t * t * (t * (6 * t - 15) + 10);
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));
/** The same angle, but less than half a turn. */
const wrap = (angle: number): number => angle - TURN * Math.round(angle / TURN);
const liesDown = (pose: Pose): boolean => pose.pitch > 1;
const isAtGun = (doing: Doing): boolean => doing === "mount" || doing === "ready";
const stanceIn = ({ dugIn, pinned }: Situation): moves.Stance =>
  dugIn ? "upright" : pinned ? "lying" : "down";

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
  /** Whether it goes down or gets up on the way, by way of the knees. */
  #lies: boolean | undefined;
  #now: Pose | undefined;
  #speed = 0;
  #moving = false;
  /** Pairs of steps taken. */
  #phase: number;
  #seconds: number;
  readonly #shot = { ...moves.NO_SHOT };
  #wasAiming = false;
  /** How far the gun is set up. */
  #gunUp = 0;
  #stance: moves.Stance = "down";
  /** Where the last target was, in the same terms as the heading. */
  #target = 0;
  #shots: number;
  #heading: number | undefined;
  #turned = 0;
  #ledge: Ledge | undefined;
  #rises = false;
  #hiding: Hiding = "crouch";
  #suppressed = false;

  constructor(id: number, rig: Rig, manner: moves.Manner) {
    this.#id = id;
    this.#rig = rig;
    this.#manner = manner;
    // Nobody marches in time, or breathes in time either.
    this.#phase = id * 0.37;
    this.#seconds = id * 1.37;
    this.#shots = id;
  }

  get doing(): Doing {
    return this.#doing;
  }

  get turned(): number {
    return this.#turned;
  }

  fire(bearing: number): void {
    this.#target = bearing;
    this.#shots++;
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
    // Nobody aims with a gun that has just been packed up.
    const packed = this.#manner.setsUp && around.gun === Gun.packed;
    const aimed = shot.ago < AIMING_SECONDS && !packed;
    const side = wrap(this.#target - around.heading - this.#turned);
    // Whoever only now raises the weapon does so in the right direction.
    if (shot.ago === 0 && !this.#wasAiming) shot.side = side;
    else shot.side += limit(SWING_RATE * seconds, side - shot.side);
    this.#wasAiming = aimed;
    shot.ago += seconds;

    this.#rises = (around.ledge?.climbed ?? 0) > (this.#ledge?.climbed ?? 0);
    this.#ledge = around.ledge;
    this.#suppressed = around.suppressed;
    this.#gunUp = around.gunUp;
    const [doing, stance] = [this.#choose(around, aimed), stanceIn(around)];
    // From setting up to ready, the gun only goes further up. That is no change.
    const same = isAtGun(doing)
      ? isAtGun(this.#doing) && stance === this.#stance
      : doing === this.#doing;
    if (!same) {
      this.#before = last;
      this.#lies = undefined;
      this.#since = seconds;
      const flat = isAtGun(doing) && stance === "lying";
      const down = doing === "prone" || doing === "crawl" || flat;
      const lies = last !== undefined && down !== liesDown(last);
      this.#change = lies ? LIE_SECONDS : doing === "aim" ? AIM_SECONDS : CHANGE_SECONDS;
      if (doing === "brace" || doing === "blind") this.#change = UP_SECONDS;
    }
    [this.#doing, this.#stance] = [doing, stance];
    this.#turn(around.heading, seconds);
    if (known) {
      const stride = doing === "crawl" ? moves.CRAWL_STRIDE : moves.strideAt(this.#speed);
      this.#phase += moved / stride;
    }
  }

  #choose(around: Situation, aimed: boolean): Doing {
    const { suppressed, pinned, working, dugIn, gun, ledge } = around;
    const atGun = gun !== Gun.packed && this.#manner.setsUp;
    const handles = gun === Gun.ready ? "ready" : "mount";
    if (ledge && ledge.climbed > 0) {
      if (ledge.climbed < 1) return "climb";
      if (atGun && !pinned && !ledge.below) return handles;
      if (!this.#moving) return this.#chooseOnLedge(ledge, around, aimed);
    }
    // With a ledge, only those who stay on the floor set it up down there.
    if (atGun && (!ledge || this.#manner.planted)) {
      if (pinned) return dugIn || gun !== Gun.ready ? "huddle" : "prone";
      return handles;
    }
    if (pinned && !dugIn) return this.#moving ? "crawl" : "prone";
    if (this.#moving) return suppressed || pinned ? "duck" : "run";
    if (pinned) return "huddle";
    if (working && this.#manner.digs) return "dig";
    if (suppressed) return "kneel";
    return aimed ? "aim" : "stand";
  }

  #chooseOnLedge(
    { below }: Ledge,
    { suppressed, pinned }: Situation,
    aimed: boolean,
  ): "watch" | "brace" | "blind" | "hide" {
    const [every, from, to] = this.#manner.reloads ?? [1, 0, 0];
    const { ago } = this.#shot;
    const reloads = this.#shots % every === 0 && ago > from && ago < to;
    if (!below && !reloads && aimed) return pinned ? "blind" : "brace";
    if (!below && !reloads && !suppressed && !pinned) return "watch";
    // Whatever is on the back would show over the edge.
    const ways: Hiding[] = this.#manner.pack > 0.2 ? ["along"] : ["crouch", "sit", "along"];
    if (this.#doing !== "hide") {
      this.#hiding = (reloads ? ways[0] : ways[this.#id % ways.length]) ?? "along";
    }
    return "hide";
  }

  /** Turns to where they have to face for what they do, or back to where they should. */
  #turn(heading: number, seconds: number): void {
    const wanted = this.#facing(heading);
    if (wanted !== undefined)
      this.#turned = wrap(this.#turned - heading + (this.#heading ?? heading));
    this.#heading = heading;
    const left = wrap((wanted ?? heading) - heading - this.#turned);
    this.#turned += limit(TURN_RATE * seconds, left * Math.min(1, TURN_SHARE * seconds));
    if (Math.abs(this.#turned) < 0.001) this.#turned = 0;
  }

  #facing(heading: number): number | undefined {
    if (!this.#ledge) return undefined;
    const { wall, climbed } = this.#ledge;
    if (climbed === 0) return this.#facingOnFloor(heading, wall);
    const off = wrap(heading - wall);
    if (climbed < 1) return this.#rises ? wall + limit(FACES_WALL, off) : undefined;
    // Nobody has to turn further than necessary.
    const side = Math.abs(off) > 0.15 ? Math.sign(off) : this.#id % 2 === 0 ? 1 : -1;
    if (this.#doing === "blind") {
      // With the left arm ahead, and the knees not in the wall.
      const aims = wrap(this.#target - wall);
      return wall + (Math.abs(aims) < TURN / 4 ? Math.max(0.6, aims + ASIDE) : aims + ASIDE);
    }
    if (this.#doing !== "hide") return undefined;
    if (this.#hiding === "sit") return wall + 0.94 * Math.PI * side;
    return wall + (this.#hiding === "along" ? Math.PI / 2 : 1.35) * side;
  }

  /** What stands on the ground ahead of them on the right needs the middle of the trench. */
  #facingOnFloor(heading: number, wall: number): number | undefined {
    const { stands } = this.#rig;
    const kneels = this.#gunUp > 0 || this.#doing === "aim" || this.#doing === "kneel";
    if (!stands || !kneels) return undefined;
    const right = Math.atan2(stands.aside, stands.ahead);
    const now = heading + this.#turned;
    // They stay the way they are if the other one is hardly better.
    const cost = (way: number) => Math.abs(wrap(way - heading)) + 0.3 * Math.abs(wrap(way - now));
    const ways = [wall + TURN / 4 - right, wall - TURN / 4 - right] as const;
    return cost(ways[0]) < cost(ways[1]) ? ways[0] : ways[1];
  }

  pose(): Pose {
    this.#now ??= this.#blend(this.#goal());
    return this.#now;
  }

  #goal(): Pose {
    const [rig, manner, shot] = [this.#rig, this.#manner, this.#shot];
    const [phase, speed, seconds] = [this.#phase, this.#speed, this.#seconds];
    const up = this.#gunUp;
    const moment = { shot, seconds, up };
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
        return { ...moves.huddle(rig, manner, seconds), bipod: up };
      case "prone":
        return moves.prone(rig, manner, moment);
      case "crawl":
        return moves.crawl(rig, manner, phase);
      case "dig":
        return moves.dig(rig, seconds);
      case "climb":
        return ledgeMoves.climb(rig, manner, this.#ledge?.climbed ?? 1, this.#ledge?.up ?? 1);
      case "watch":
        return ledgeMoves.watch(rig, manner, seconds);
      case "brace":
        return ledgeMoves.brace(rig, manner, moment, this.#suppressed);
      case "blind":
        return { ...ledgeMoves.blind(rig, manner, moment), bipod: up };
      case "hide": {
        const p =
          this.#hiding === "crouch"
            ? ledgeMoves.crouch(rig, manner, seconds)
            : ledgeMoves.sit(rig, manner, seconds, this.#hiding === "along");
        return { ...p, bipod: up };
      }
      case "mount":
      case "ready":
        if (this.#ledge?.climbed === 1) {
          return ledgeMoves.mount(rig, manner, up, moment, this.#suppressed);
        }
        return this.#doing === "ready"
          ? moves.man(rig, manner, this.#stance, moment)
          : moves.mount(rig, manner, up, this.#stance, moment);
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
    this.#lies ??= liesDown(before) !== liesDown(goal);
    if (!this.#lies) return mix(before, goal, smooth(t));
    const knees = moves.kneel(this.#rig, this.#manner, { shot: moves.NO_SHOT, seconds: 0 });
    if (t < 0.5) return mix(before, knees, smooth(2 * t));
    return mix(knees, goal, smooth(2 * t - 1));
  }
}
