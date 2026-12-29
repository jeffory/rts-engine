/** What a gun drone is seen doing. It follows from what the simulation says. */

import * as THREE from "three";
import { FLIES_M } from "../aloft.ts";
import type { Actor, Crash, Situation, Struck } from "../figures.ts";
import { Spring } from "../spring.ts";
import { shotDown } from "./death.ts";
import { type Pose, turnedBy } from "./pose.ts";
import { JOINTS } from "./rig.ts";

export { STILL_AFTER } from "./death.ts";
export { bend, type Pose } from "./pose.ts";

/** From how many metres on it lowers its guns at an enemy, which is how far they shoot. */
export const SHOOTS_M = 45;

const TURN = 2 * Math.PI;
/** Slow enough that every picture shows them a little further on, with two blades. */
const BLADE_RATE = 2.3 * TURN;
/** It looks at whom it shoots at for so long, and turns that fast. */
const [LOOKS_SECONDS, TURN_RATE, TURN_SHARE] = [1.6, 5, 7];
/** How fast the speed that one sees follows the real one, and how fast that is forgotten. */
const [SPEED_RATE, CHANGE_RATE] = [9, 5];
/** How far it leans, for each metre per second, and for each of those in a second. */
const [LEANS_SPEED, LEANS_CHANGE, MOST_LEAN] = [0.022, 0.05, 0.5];
const LEAN_RATE = 12;
/** Nothing flies this fast. It was put somewhere else. */
const MOST_SPEED = 30;
/** Those next to each other do not fly equally high, so that no ring cuts into another. */
const LEVELS_M = [0, 0.24, -0.24];
/** How far the guns turn on the ring to the sides, up and down, and how fast. */
const [ASIDE, UP, DOWN, AIM_RATE] = [0.6, 0.3, 0.75, 14];
/** With nobody there it looks at the ground a little ahead. */
const IDLE_DOWN = 0.14;
/** Where people are hit, over the ground. */
const CHEST_M = 1;
const [BACK_SECONDS, FORWARD_SECONDS] = [0.02, 0.09];

const limit = (least: number, x: number, most: number): number =>
  Math.min(most, Math.max(least, x));
const round = (angle: number): number => angle - TURN * Math.round(angle / TURN);

/** How far back a gun is some time after its shot, from 0 to 1. They fire ten times in a second. */
const kicked = (seconds: number): number =>
  seconds < BACK_SECONDS
    ? seconds / BACK_SECONDS
    : Math.max(0, 1 - (seconds - BACK_SECONDS) / FORWARD_SECONDS);

const [way, held] = [new THREE.Vector3(), new THREE.Matrix4()];

export class GunDrone implements Actor<Pose> {
  readonly #id: number;
  #seconds: number;
  /** The way that the simulation says, and the one that it looks. */
  #heading: number | undefined;
  #looks = 0;
  /** How high over the ground there it is drawn, without its own height. */
  #over = 0;
  /** Metres per second to the east and to the south, and the same a little later. */
  readonly #speed = { x: 0, z: 0 };
  readonly #before = { x: 0, z: 0 };
  /** How it leans to the east and to the south. */
  readonly #lean = { x: 0, z: 0 };
  /** At what it has shot last: which way, how far, and when. */
  #bearing = 0;
  #away = 0;
  #sinceShot = Number.POSITIVE_INFINITY;
  readonly #sinceKick: [number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  #shots = 0;
  /** How far down it aims, from level. */
  #down = IDLE_DOWN;
  #aside = 0;
  /** Each shot pushes it back. */
  readonly #pushed = new Spring(150, 13);
  #crash: Crash | undefined;

  constructor(id: number) {
    this.#id = id;
    this.#seconds = id * 1.91;
  }

  get doing(): "fire" | "fly" | "hover" {
    if (this.#sinceShot < LOOKS_SECONDS) return "fire";
    return Math.hypot(this.#speed.x, this.#speed.z) > 0.5 ? "fly" : "hover";
  }

  get turned(): number {
    return round(this.#looks - (this.#heading ?? this.#looks));
  }

  get crash(): Crash | undefined {
    return this.#crash;
  }

  /** The gun that has just fired. They take turns. */
  get barrel(): number {
    return this.#shots % 2;
  }

  fire(bearing: number, _struck?: Struck, away = 0): void {
    this.#bearing = bearing;
    this.#away = away;
    this.#sinceShot = 0;
    this.#sinceKick[++this.#shots % 2 === 0 ? 0 : 1] = 0;
    this.#pushed.push(-0.11);
  }

  advance(moved: number, around: Situation, seconds: number): void {
    if (seconds <= 0) return;
    const { heading, went, over = 0 } = around;
    if (this.#heading === undefined) this.#looks = heading;
    this.#heading = heading;
    this.#over = over;
    this.#seconds += seconds;
    this.#sinceShot += seconds;
    this.#sinceKick[0] += seconds;
    this.#sinceKick[1] += seconds;
    const [x, z] = went
      ? [went.x, went.z]
      : [moved * Math.sin(heading), -moved * Math.cos(heading)];
    if (Math.hypot(x, z) < MOST_SPEED * seconds) this.#follow(x / seconds, z / seconds, seconds);

    // It flies any way that it likes, and looks at whom it shoots at.
    const wanted = this.#sinceShot < LOOKS_SECONDS ? this.#bearing : heading;
    const left = round(wanted - this.#looks) * Math.min(1, TURN_SHARE * seconds);
    this.#looks = round(this.#looks + limit(-TURN_RATE * seconds, left, TURN_RATE * seconds));
    this.#aim(around, seconds);
    this.#pushed.advance(seconds);
  }

  #follow(x: number, z: number, seconds: number): void {
    const [now, before] = [this.#speed, this.#before];
    const [soon, later] = [Math.min(1, SPEED_RATE * seconds), Math.min(1, CHANGE_RATE * seconds)];
    now.x += (x - now.x) * soon;
    now.z += (z - now.z) * soon;
    before.x += (now.x - before.x) * later;
    before.z += (now.z - before.z) * later;
    // The way that it is pushed: ahead as it speeds up, back as it slows down.
    const leans = (axis: "x" | "z") =>
      LEANS_SPEED * now[axis] + LEANS_CHANGE * CHANGE_RATE * (now[axis] - before[axis]);
    const [toX, toZ] = [leans("x"), leans("z")];
    const much = Math.max(1, Math.hypot(toX, toZ) / MOST_LEAN);
    const quick = Math.min(1, LEAN_RATE * seconds);
    this.#lean.x += (toX / much - this.#lean.x) * quick;
    this.#lean.z += (toZ / much - this.#lean.z) * quick;
  }

  /** At whom it shot last, or else as far down as the nearest enemy is. */
  #aim({ heading, ground, prey }: Situation, seconds: number): void {
    const fights = this.#sinceShot < LOOKS_SECONDS;
    const high = this.#over + FLIES_M + this.#level() + JOINTS[0][1];
    const off = round(this.#bearing - heading);
    const there = fights ? ground(this.#away * Math.sin(off), this.#away * Math.cos(off)) : 0;
    const away = fights ? this.#away : prey;
    const down =
      away === undefined ? IDLE_DOWN : Math.atan2(high - there - CHEST_M, Math.max(1, away));
    const soon = Math.min(1, AIM_RATE * seconds);
    this.#down += (down - this.#down) * soon;
    const aside = fights ? limit(-ASIDE, round(this.#bearing - this.#looks), ASIDE) : 0;
    this.#aside += (aside - this.#aside) * soon;
  }

  #level(): number {
    return LEVELS_M[this.#id % LEVELS_M.length] ?? 0;
  }

  pose(): Pose {
    const [t, id] = [this.#seconds, this.#id];
    const { x, z } = this.#lean;
    const [sin, cos] = [Math.sin(this.#looks), Math.cos(this.#looks)];
    const pitch = x * sin - z * cos + this.#pushed.at + 0.02 * Math.sin(t * 1.3 + id);
    const roll = x * cos + z * sin + 0.025 * Math.sin(t * 1.7 + 2 * id);
    const up = FLIES_M + this.#level() + 0.05 * Math.sin(t * 1.9) + 0.03 * Math.sin(t * 3.1 + id);
    return {
      up,
      side: 0.04 * Math.sin(t * 1.1 + id),
      ahead: 0.04 * Math.sin(t * 0.9 + 3 * id),
      pitch,
      roll,
      tumble: 0,
      spin: 0,
      ...this.#against(pitch, roll),
      kicks: [kicked(this.#sinceKick[0]), kicked(this.#sinceKick[1])],
      turned: round(BLADE_RATE * t),
      blurred: true,
    };
  }

  /** The hull leans, and the guns still point at the same place. */
  #against(pitch: number, roll: number): Pick<Pose, "aside" | "down"> {
    const flat = Math.cos(this.#down);
    way.set(flat * Math.sin(this.#aside), -Math.sin(this.#down), -flat * Math.cos(this.#aside));
    way.applyMatrix4(turnedBy(held, { pitch, roll, tumble: 0, spin: 0 }).transpose());
    return {
      aside: limit(-ASIDE, Math.atan2(way.x, -way.z), ASIDE),
      down: limit(-UP, Math.asin(limit(-1, -way.y, 1)), DOWN),
    };
  }

  die({ ground }: Situation): (age: number) => Pose {
    const pose = this.pose();
    const from = { ...pose, up: pose.up + this.#over };
    const [sin, cos] = [Math.sin(this.#looks), Math.cos(this.#looks)];
    const { x, z } = this.#speed;
    const goes = { right: x * cos + z * sin, ahead: x * sin - z * cos };
    const { pose: falls, crash } = shotDown(from, this.#id, ground, goes);
    this.#crash = crash;
    return falls;
  }
}
