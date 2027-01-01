/** What one soldier is seen doing. It follows from what the simulation says. */

import { Gun, Role } from "../../sim/snapshot.ts";
import type { Actor, AtDoor, Cover, Ledge, Situation, Step } from "../figures.ts";
import * as barrels from "./barrels.ts";
import * as doorMoves from "./door-moves.ts";
import { LOADED } from "./kit.ts";
import * as ledgeMoves from "./ledge-moves.ts";
import * as moves from "./moves.ts";
import { mix, type Pose } from "./pose.ts";
import type { Rig } from "./rig.ts";
import * as throwMoves from "./throw-moves.ts";
import * as wallMoves from "./wall-moves.ts";

type OnLedge = "climb" | "watch" | "brace" | "blind" | "hide";
/** Beside a door, in it, and through it. */
type AtDoors = "reel" | "press" | "shield" | "lean" | "storm";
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
  /** On the spot. On the run only the arms do it. */
  | "throw"
  /** Sets a gun up or packs it up. */
  | "mount"
  | "ready"
  /** Shoots over a low wall. They can also hide behind one. */
  | "over"
  | AtDoors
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
/** Those this far from a door look outwards, as in the simulation, and the last one is low. */
const [COVERS_M, KNEELS_M] = [2.1, 2.85];
/** From the wall round the post of a door, or back. */
const LEAN_SECONDS = 0.28;
/** Nobody has time to get ready for a blast. */
const REEL_SECONDS = 0.18;
/** Down to the ground or up again, by way of the knees. */
const LIE_SECONDS = 0.75;
/** From below the edge of a trench up to it. */
const UP_SECONDS = 0.25;
/** The same for a throw, which waits for nobody. */
const [READY_SECONDS, RISE_SECONDS] = [0.2, 0.5];
/** How fast they turn to the wall or away from it: at most, and for each radian left. */
const [TURN_RATE, TURN_SHARE] = [6, 9];
/** How far from the wall they may look when they get up there. */
const FACES_WALL = 0.5;
/** A low wall this far to the side of where they look, in radians, is no good to them. */
const [IN_FRONT, STAYS_IN_FRONT] = [1.1, 1.3];
/** Whoever is further away shoots over those who are on their knees at the wall. */
const FIRST_ROW_M = 1.6;
/** How long whoever is pinned behind one stays up after a shot. */
const PEEKS_SECONDS = 0.9;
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
/** An edge is one stance, wherever exactly it is. */
const alike = (a: moves.Stance, b: moves.Stance): boolean =>
  a === b || (typeof a === "object" && typeof b === "object");

const { throwing, toss } = throwMoves;
const NO_COVER: Cover = { way: 0, away: 9, high: 0 };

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
  readonly #spin: barrels.Spin = { angle: 0, rate: 0 };
  /** How far the gun is set up. */
  #gunUp = 0;
  #stance: moves.Stance = "down";
  readonly #edge: moves.Edge = { right: 0, ahead: 0, high: 0 };
  readonly #step: Step = { right: 0, ahead: 0, high: 0 };
  /** Where the last target was, in the same terms as the heading. */
  #target = 0;
  #shots: number;
  /** The last throw, and where that went. */
  readonly #throw = { ...throwMoves.NO_THROW, way: "over" as throwMoves.Way };
  // With a 0 the engine would take it for a whole number, and the first throw of a
  // battle would cost it all code that it has compiled for soldiers.
  #thrownTo = Number.NaN;
  readonly #wears: number;
  #heading: number | undefined;
  #turned = 0;
  #ledge: Ledge | undefined;
  /** The low wall that they are behind. */
  #cover: Cover | undefined;
  #door: AtDoor | undefined;
  #rises = false;
  #hiding: Hiding = "crouch";
  #suppressed = false;
  #pinned = false;
  #dugIn = false;

  constructor(id: number, rig: Rig, manner: moves.Manner, wears = 0) {
    this.#id = id;
    this.#wears = wears;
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

  /** The rocket is gone with the shot, and there is another one once they have reloaded. */
  get wears(): number {
    const [, , until] = this.#manner.reloads ?? [1, 0, 0];
    return this.#shot.ago < until ? this.#wears & ~LOADED : this.#wears;
  }

  /** To see over an edge that is too high for them. */
  get step(): Step | undefined {
    // The ledge in a trench is one already.
    if (this.#ledge || typeof this.#stance !== "object") return undefined;
    const high = moves.stepFor(this.#stance);
    if (high === 0) return undefined;
    // It is there before anyone climbs onto it.
    this.#step.high = high * Math.min(1, this.#gunUp / 0.12);
    return moves.rimOf(this.#step, this.#stance);
  }

  fire(bearing: number): void {
    this.#target = bearing;
    this.#shots++;
    this.#shot.ago = 0;
  }

  throw(bearing: number, way: throwMoves.Way = "over"): void {
    this.#thrownTo = bearing;
    [this.#throw.ago, this.#throw.way] = [0, way];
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
    if (this.#rig.barrels) barrels.advance(this.#spin, shot.ago, seconds);
    this.#throw.ago += seconds;
    this.#throw.side = wrap(this.#thrownTo - around.heading - this.#turned);

    this.#rises = (around.ledge?.climbed ?? 0) > (this.#ledge?.climbed ?? 0);
    this.#ledge = around.ledge;
    this.#door = around.door;
    [this.#suppressed, this.#pinned] = [around.suppressed, around.pinned];
    this.#dugIn = around.dugIn;
    this.#gunUp = around.gunUp;
    const stance = this.#stanceIn(around);
    this.#cover = this.#behind(around);
    const doing = this.#choose(around, aimed, stance);
    // From setting up to ready, the gun only goes further up. That is no change.
    const same = isAtGun(doing)
      ? isAtGun(this.#doing) && alike(stance, this.#stance)
      : doing === this.#doing;
    if (!same) {
      this.#before = last;
      this.#lies = undefined;
      this.#since = seconds;
      const flat = isAtGun(doing) && stance === "lying";
      const down = doing === "prone" || doing === "crawl" || flat;
      const lies = last !== undefined && down !== liesDown(last);
      this.#change = lies ? LIE_SECONDS : doing === "aim" ? AIM_SECONDS : CHANGE_SECONDS;
      const comesUp = doing === "over" && this.#doing === "hide";
      if (doing === "brace" || doing === "blind" || comesUp) this.#change = UP_SECONDS;
      if (doing === "lean" || this.#doing === "lean") this.#change = LEAN_SECONDS;
      if (doing === "reel") this.#change = REEL_SECONDS;
      if (doing === "throw") this.#change = lies ? RISE_SECONDS : READY_SECONDS;
    }
    [this.#doing, this.#stance] = [doing, stance];
    this.#turn(around.heading, seconds);
    if (known) {
      const stride = doing === "crawl" ? moves.CRAWL_STRIDE : moves.strideAt(this.#speed);
      this.#phase += moved / stride;
    }
  }

  /** The wall between them and whoever they look at. */
  #behind({ cover, heading, ledge, dugIn }: Situation): Cover | undefined {
    if (!cover || ledge || dugIn || this.#manner.planted) return undefined;
    const most = this.#cover ? STAYS_IN_FRONT : IN_FRONT;
    return Math.abs(wrap(cover.way - heading)) < most ? cover : undefined;
  }

  /** How they would handle a gun here. */
  #stanceIn(around: Situation): moves.Stance {
    const { gun, rests, dugIn, pinned } = around;
    if (gun !== Gun.packed && rests && this.#findEdge(around)) return this.#edge;
    return dugIn ? "upright" : pinned ? "lying" : "down";
  }

  #findEdge({ heading, aim, ground, ledge }: Situation): boolean {
    if (!ledge) return moves.findEdge(this.#edge, ground, aim - heading);
    return ledgeMoves.findBank(this.#edge, this.#rig, this.#manner, ground);
  }

  #choose(around: Situation, aimed: boolean, stance: moves.Stance): Doing {
    const { suppressed, pinned, working, dugIn, gun, ledge } = around;
    const atGun = gun !== Gun.packed && this.#manner.setsUp;
    const handles = gun === Gun.ready ? "ready" : "mount";
    const ducks = dugIn || typeof stance === "object";
    const throws = this.#throw.ago < throwMoves.secondsOf(this.#throw.way);
    if (around.dazed) return "reel";
    if (ledge && ledge.climbed > 0) {
      if (ledge.climbed < 1) return "climb";
      if (atGun && !pinned && !ledge.below) return handles;
      if (throws && !atGun && !this.#moving) return "throw";
      if (!this.#moving) return this.#chooseOnLedge(ledge, around, aimed);
    }
    // With a ledge, only those who stay on the floor set it up down there.
    if (atGun && (!ledge || this.#manner.planted)) {
      if (pinned && ducks) return "huddle";
      return pinned && handles === "ready" ? "prone" : handles;
    }
    if (throws) return !this.#moving ? "throw" : suppressed || pinned ? "duck" : "run";
    const atDoor = this.#chooseAtDoor(aimed);
    if (atDoor) return atDoor;
    if (this.#cover && !this.#moving && (pinned || !working)) {
      if (pinned) return this.#shot.ago < PEEKS_SECONDS ? "over" : "hide";
      if (suppressed || (aimed && this.#cover.away < FIRST_ROW_M)) return "over";
    }
    if (pinned && !dugIn) return this.#moving ? "crawl" : "prone";
    if (this.#moving) return suppressed || pinned ? "duck" : "run";
    if (pinned) return "huddle";
    if (working && this.#manner.digs) return "dig";
    if (suppressed) return "kneel";
    return aimed ? "aim" : "stand";
  }

  /** What there is to do for those who clear a structure, unless they are on their way there. */
  #chooseAtDoor(aimed: boolean): Doing | undefined {
    if (!this.#door) return undefined;
    const { role, at, braces, aside } = this.#door;
    if (role === Role.Inside) return this.#moving ? "storm" : "aim";
    if (this.#moving) return undefined;
    if (at === "away") return aimed || this.#id % 3 > 0 ? "aim" : "kneel";
    if (braces) return "shield";
    // The outer two of each side keep the others covered.
    if (Math.abs(aside) > COVERS_M) return Math.abs(aside) > KNEELS_M ? "kneel" : "aim";
    return at === "post" && this.#shot.ago < doorMoves.LEANS_SECONDS ? "lean" : "press";
  }

  /** On which side of them the door is once they have their back to the wall. */
  get #doorSide(): number {
    return (this.#door?.aside ?? 0) > 0 ? -1 : 1;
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
    // Nobody sits down next to a gun that stays up there.
    const besideGun = typeof this.#stance === "object";
    const all: Hiding[] = besideGun ? ["crouch"] : ["crouch", "sit", "along"];
    // Whatever is on the back would show over the edge.
    const ways: Hiding[] = this.#manner.pack > 0.2 ? ["along"] : all;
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
    if (this.#doing === "throw") return this.#thrownTo;
    if (this.#door && (this.#doing === "press" || this.#doing === "shield")) {
      return this.#door.out + 0.12 * this.#doorSide;
    }
    if (this.#cover && this.#doing === "hide") {
      const { way } = this.#cover;
      const off = wrap(heading - way);
      return way + (TURN / 4) * (off > 0 || (off === 0 && this.#id % 2 === 0) ? 1 : -1);
    }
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
    this.#now ??= this.#turnBarrels(this.#blend(this.#goal()));
    return this.#now;
  }

  #turnBarrels(p: Pose): Pose {
    return this.#rig.barrels ? { ...p, spun: this.#spin.angle } : p;
  }

  #goal(): Pose {
    const [rig, manner, shot] = [this.#rig, this.#manner, this.#shot];
    const [phase, speed, seconds] = [this.#phase, this.#speed, this.#seconds];
    const up = this.#gunUp;
    const moment = { shot, seconds, up };
    switch (this.#doing) {
      case "run":
        return throwing(manner, moves.run(rig, manner, phase, speed, shot), this.#throw);
      case "duck":
        return throwing(manner, moves.duck(rig, manner, phase, speed, shot), this.#throw);
      case "throw":
        return toss(rig, manner, this.#throw, this.#footing(), seconds);
      case "press":
        return doorMoves.press(rig, manner, this.#doorSide, seconds);
      case "shield":
        return doorMoves.shield(rig, manner, this.#doorSide, seconds);
      case "lean":
        // They look the other way than with the back to the wall.
        return doorMoves.lean(rig, manner, moment, -this.#doorSide);
      case "reel":
        return doorMoves.reel(rig, manner, this.#since);
      case "storm":
        return doorMoves.storm(rig, manner, phase, speed, shot);
      case "stand":
        return moves.stand(rig, manner, seconds);
      case "aim":
        return moves.aim(rig, manner, moment);
      case "kneel":
        return moves.kneel(rig, manner, moment);
      case "huddle":
        if (typeof this.#stance === "object") {
          return moves.shelter(rig, manner, this.#stance, moment);
        }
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
        return this.#atBank({ ...ledgeMoves.blind(rig, manner, moment), bipod: up });
      case "over":
        return wallMoves.over(rig, manner, this.#cover ?? NO_COVER, moment);
      case "hide": {
        if (this.#cover) return wallMoves.hide(rig, manner, seconds, this.#id % 2 === 0);
        const p =
          this.#hiding === "crouch"
            ? ledgeMoves.crouch(rig, manner, seconds)
            : ledgeMoves.sit(rig, manner, seconds, this.#hiding === "along");
        const hidden = this.#atBank({ ...p, bipod: up });
        // Lets go of a gun that stays up there, and covers the head instead.
        hidden.cover = hidden.rest;
        return hidden;
      }
      case "mount":
      case "ready":
        if (this.#ledge?.climbed === 1) {
          return this.#atBank(ledgeMoves.mount(rig, manner, up, moment, this.#suppressed));
        }
        return this.#doing === "ready"
          ? moves.man(rig, manner, this.#stance, moment)
          : moves.mount(rig, manner, up, this.#stance, moment);
    }
  }

  /** What they stand on to throw. */
  #footing(): throwMoves.Footing {
    if (this.#ledge?.climbed === 1) {
      return this.#pinned || this.#ledge.below ? "below" : "edge";
    }
    return this.#suppressed && !this.#dugIn ? "kneel" : "stand";
  }

  /** On the ledge the gun stands on the bank, if there is one. */
  #atBank(p: Pose): Pose {
    if (typeof this.#stance !== "object") return p;
    return ledgeMoves.restOn(p, this.#stance, this.#turned, this.#gunUp);
  }

  die({ dugIn }: Situation): (age: number) => Pose {
    const from = this.pose();
    // In a trench there is no room to stretch out. They slump down instead.
    const way = dugIn ? "slump" : (WAYS[this.#id % WAYS.length] ?? "back");
    return (age) => this.#turnBarrels(moves.fall(this.#rig, this.#manner, from, way, age));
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
