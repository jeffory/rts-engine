/** What an aircraft is seen doing: it leans the way that it flies, dives, and falls down. */

import * as THREE from "three";
import { SOARS_M } from "../aloft.ts";
import type { Actor, Crash, Situation, Struck } from "../figures.ts";
import { hinge, writeBones } from "../joints.ts";
import { Leaning, type Leans } from "../leaning.ts";
import { Spring } from "../spring.ts";

/** Metres and radians. Leaning forward, turning right and rolling right are positive. */
export interface Pose {
  /** Of its underside, from the ground below it. */
  up: number;
  pitch: number;
  roll: number;
  spin: number;
}

export interface Flies {
  leans: Leans;
  /** How far it moves up and down where it hovers, in metres. */
  sways: number;
  /** Those who strike by hand come down for that. */
  dives?: boolean;
}

/** Nothing flies this fast. It was put somewhere else. */
const MOST_SPEED = 30;
/** Those next to each other do not fly equally high, so that no wing cuts into another. */
const LEVELS_M = [0, 0.7, -0.7, 0.35, -0.35];
/** Whoever has struck stays this low, for so long, and gets there this fast. */
const [LOW_M, STAYS_SECONDS, DIVES, CLIMBS] = [1.1, 1.8, 9, 2.2];
/** One that is hit falls like a stone, and spins on its way. */
const [GRAVITY, SPINS] = [9.8, 2.4];
/** It comes to lie a little askew. */
const LIES = 0.16;
/** The dead no longer move after this many seconds. */
export const STILL_AFTER = Math.sqrt((2 * (SOARS_M + 4)) / GRAVITY);

export class Aircraft implements Actor<Pose> {
  readonly #id: number;
  readonly #how: Flies;
  readonly #leaning: Leaning;
  /** Each shot pushes it back. */
  readonly #pushed = new Spring(90, 9);
  #seconds: number;
  #heading = 0;
  #sinceStrike = Number.POSITIVE_INFINITY;
  /** How far down it has dived, from 0 to 1. */
  #dived = 0;
  #over = 0;
  #crash: Crash | undefined;

  constructor(id: number, how: Flies) {
    this.#id = id;
    this.#how = how;
    this.#seconds = id * 1.91;
    this.#leaning = new Leaning(how.leans);
  }

  get doing(): "dive" | "fly" | "hover" {
    if (this.#dived > 0.5) return "dive";
    const { x, z } = this.#leaning.speed;
    return Math.hypot(x, z) > 0.5 ? "fly" : "hover";
  }

  get flies(): number {
    const [t, id] = [this.#seconds, this.#id];
    const level = SOARS_M + (LEVELS_M[id % LEVELS_M.length] ?? 0);
    const sways = this.#how.sways * (Math.sin(t * 1.3) + 0.5 * Math.sin(t * 2.3 + id));
    return level + sways + this.#dived * (LOW_M - level);
  }

  get crash(): Crash | undefined {
    return this.#crash;
  }

  fire(_bearing: number, struck?: Struck): void {
    if (this.#how.dives && struck) this.#sinceStrike = 0;
    else this.#pushed.push(-0.05);
  }

  advance(moved: number, { heading, went, over = 0 }: Situation, seconds: number): void {
    if (seconds <= 0) return;
    this.#heading = heading;
    this.#over = over;
    this.#seconds += seconds;
    this.#sinceStrike += seconds;
    const way = went ?? { x: moved * Math.sin(heading), z: -moved * Math.cos(heading) };
    if (Math.hypot(way.x, way.z) < MOST_SPEED * seconds) this.#leaning.follow(way, seconds);
    const low = this.#sinceStrike < STAYS_SECONDS;
    const share = Math.min(1, (low ? DIVES : CLIMBS) * seconds);
    this.#dived += ((low ? 1 : 0) - this.#dived) * share;
    this.#pushed.advance(seconds);
  }

  pose(): Pose {
    const { pitch, roll } = this.#leaning.seenFrom(this.#heading);
    return { up: this.flies, pitch: pitch + this.#pushed.at, roll, spin: 0 };
  }

  die({ ground }: Situation): (age: number) => Pose {
    const from = this.pose();
    const high = from.up + this.#over;
    const [below, hand] = [ground(0, 0), this.#id % 2 === 0 ? 1 : -1];
    const lands = Math.sqrt((2 * Math.max(0.1, high - below)) / GRAVITY);
    this.#crash = { after: lands, at: { right: 0, ahead: 0, high: 0 } };
    return (age) => {
      const part = Math.min(1, age / lands);
      const mix = (a: number, b: number) => a + (b - a) * part;
      return {
        up: mix(high, below) + (high - below) * (part - part ** 2),
        pitch: mix(from.pitch, LIES),
        roll: mix(from.roll, hand * LIES) + 0.5 * hand * Math.sin(Math.PI * part),
        spin: hand * SPINS * lands * part ** 1.5,
      };
    };
  }
}

const bone = new THREE.Matrix4();

/** Writes its only bone into an array, from some index on. It turns about its middle. */
export function bend(out: Float32Array, offset: number, p: Pose, middle: number): void {
  hinge(bone.identity(), [0, middle, 0], p.pitch, p.spin, p.roll);
  bone.elements[13] = (bone.elements[13] ?? 0) + p.up;
  writeBones(out, offset, [bone]);
}
