/** What an aircraft is seen doing: it leans the way that it flies, dives, and falls down. */

import * as THREE from "three";
import { SOARS_M } from "../aloft.ts";
import type { Actor, Crash, Situation, Struck } from "../figures.ts";
import { hinge, type Spot, step, writeBones } from "../joints.ts";
import { Leaning, type Leans } from "../leaning.ts";
import { Spring } from "../spring.ts";
import { bonesIn, type Flier } from "./rig.ts";

/** Metres and radians. Leaning forward, turning right and rolling right are positive. */
export interface Pose {
  /** Of its underside, from the ground below it. */
  up: number;
  pitch: number;
  roll: number;
  spin: number;
  /** How far its engines point up, and how far its rotors have turned. */
  tilt: number;
  turned: number;
  /** How far its wings are raised at the shoulder, and from there on at the wrist. */
  arm: number;
  hand: number;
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
/** Engines point up this far to hover, and not at all from so many metres per second on. */
const [TILTS, TILT_RATE, CRUISES] = [0.6, 1.8, 7];
/** Radians per second. With four blades nobody sees more than that. */
const ROTORS = 15;
/** Wings beat this often in a second, and how far up and down. The hands follow a little later. */
const [BEATS, ARMS, HANDS, LATER] = [1.9, 0.5, 0.42, 1];
/** How they are held while it glides, while it dives, as it falls, and on the ground. */
const GLIDES = { arm: 0.12, hand: -0.1 };
const DIVING = { arm: 0.75, hand: -0.25 };
const FALLING = { arm: 0.9, hand: 0.5 };
const LYING = { arm: -0.36, hand: 0.1 };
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
  #tilt = TILTS;
  #shots = 0;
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

  /** Which shot was the last one, as what it fires from takes turns. */
  get barrel(): number {
    return Math.max(0, this.#shots - 1);
  }

  get crash(): Crash | undefined {
    return this.#crash;
  }

  fire(_bearing: number, struck?: Struck): void {
    if (this.#how.dives && struck) this.#sinceStrike = 0;
    else this.#pushed.push(-0.05);
    this.#shots++;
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
    const { x, z } = this.#leaning.speed;
    const tilts = TILTS * (1 - step(0, CRUISES, Math.hypot(x, z)));
    this.#tilt += (tilts - this.#tilt) * Math.min(1, TILT_RATE * seconds);
  }

  /** It beats its wings for a while, and then it glides. */
  get #wings(): { arm: number; hand: number } {
    const [t, id] = [this.#seconds, this.#id];
    const beats = Math.max(0.15, step(-0.6, 0.1, Math.sin(t * 0.8 + id * 2.1)));
    const turn = 2 * Math.PI * BEATS * t;
    const arm = mixed(GLIDES.arm, ARMS * Math.sin(turn), beats);
    const hand = mixed(GLIDES.hand, HANDS * Math.sin(turn - LATER), beats);
    return {
      arm: mixed(arm, DIVING.arm, this.#dived),
      hand: mixed(hand, DIVING.hand, this.#dived),
    };
  }

  pose(): Pose {
    const { pitch, roll } = this.#leaning.seenFrom(this.#heading);
    const parts = { tilt: this.#tilt, turned: ROTORS * this.#seconds, ...this.#wings };
    return { up: this.flies, pitch: pitch + this.#pushed.at, roll, spin: 0, ...parts };
  }

  die({ ground }: Situation): (age: number) => Pose {
    const from = this.pose();
    const high = from.up + this.#over;
    const [below, hand] = [ground(0, 0), this.#id % 2 === 0 ? 1 : -1];
    const lands = Math.sqrt((2 * Math.max(0.1, high - below)) / GRAVITY);
    this.#crash = { after: lands, at: { right: 0, ahead: 0, high: 0 } };
    return (age) => {
      const part = Math.min(1, age / lands);
      const mix = (a: number, b: number) => mixed(a, b, part);
      // Raised by the air as it falls, and limp on the ground.
      const wing = (k: "arm" | "hand") =>
        mixed(mixed(from[k], FALLING[k], step(0, 0.3, part)), LYING[k], step(0.9, 1, part));
      return {
        up: mix(high, below) + (high - below) * (part - part ** 2),
        pitch: mix(from.pitch, LIES),
        roll: mix(from.roll, hand * LIES) + 0.5 * hand * Math.sin(Math.PI * part),
        spin: hand * SPINS * lands * part ** 1.5,
        tilt: from.tilt,
        // Slower and slower until it hits the ground.
        turned: from.turned + ROTORS * lands * (part - part ** 2 / 2),
        ...{ arm: wing("arm"), hand: wing("hand") },
      };
    };
  }
}

const mixed = (a: number, b: number, part: number) => a + (b - a) * part;

const bones = Array.from({ length: 5 }, () => new THREE.Matrix4());
const [body] = bones as [THREE.Matrix4];

/** Writes its bones into an array, from some index on. It turns about its middle. */
export function bend(
  out: Float32Array,
  offset: number,
  p: Pose,
  { middle, flier }: { middle: number; flier: Flier },
): void {
  hinge(body.identity(), [0, middle, 0], p.pitch, p.spin, p.roll);
  body.elements[13] = (body.elements[13] ?? 0) + p.up;
  const { pods = [], rotors = [], wing } = flier;
  const next = (bone: number, from = body) => (bones[bone] as THREE.Matrix4).copy(from);
  pods.forEach((joint, i) => {
    hinge(next(1 + i), joint, -p.tilt, 0, 0);
  });
  rotors.forEach((middle, i) => {
    // They turn against each other.
    hinge(next(1 + i), middle, 0, i % 2 === 0 ? p.turned : -p.turned, 0);
  });
  if (wing) {
    [-1, 1].forEach((side, i) => {
      const on = ([x, y, z]: Spot): Spot => [side * x, y, z];
      const arm = next(1 + 2 * i);
      // Rolling right raises the left wing.
      hinge(arm, on(wing.shoulder), 0, 0, -side * p.arm);
      hinge(next(2 + 2 * i, arm), on(wing.wrist), 0, 0, -side * p.hand);
    });
  }
  writeBones(out, offset, bones.slice(0, bonesIn(flier)));
}
