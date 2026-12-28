/** How the ammunition drone holds itself, and what it is seen doing. */

import * as THREE from "three";
import type { Actor, Situation } from "../figures.ts";
import type { Foot, Gait } from "../gait.ts";
import { hinge, type Spot, step, writeBones } from "../joints.ts";
import { incline, tilt } from "../place.ts";
import { droneGait } from "./gait.ts";
import {
  ANKLE_M,
  AXLE_M,
  BELLY_M,
  BODY,
  BONES,
  FOOT,
  HIP,
  HOMES,
  LEG_M,
  LEGS,
  LID,
  LID_HINGE,
  SHIN,
} from "./rig.ts";

export interface Pose {
  /** Of the chest, from where it is in the model. */
  up: number;
  side: number;
  /** Leaning forward and to the right. */
  pitch: number;
  roll: number;
  /** Of the ground: metres up for each metre ahead and to the right. */
  climb: number;
  bank: number;
  /** How far the loose half of the lid is open, in radians. */
  lid: number;
  /** Front left, front right, hind left, hind right. */
  feet: readonly Foot[];
}

export type Ground = (right: number, ahead: number) => number;

const bones = Array.from({ length: BONES }, () => new THREE.Matrix4());
const boneAt = (index: number) => bones[index] as THREE.Matrix4;
const [body, lid] = [boneAt(BODY), boneAt(LID)];
const [inBody, slide] = [new THREE.Matrix4(), new THREE.Matrix4()];
const [ankle, axle] = [new THREE.Vector3(), new THREE.Vector3()];
/** It stands on so much of a foot to each side, and tilts it no further than this. */
const [SOLE_M, MOST_TILT] = [0.09, 0.9];
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));

/** Writes the bones into an array, from some index on. `ground` is its height around the middle. */
export function bend(out: Float32Array, offset: number, p: Pose, ground: Ground): void {
  // The hips stay above the feet, so the chest tilts about a point between them.
  tilt(body, p, 0, p.side, AXLE_M + p.up, 0);
  hinge(body, [0, 0, 0], p.pitch, 0, p.roll);
  body.multiply(slide.makeTranslation(0, -AXLE_M, 0));
  hinge(lid.copy(body), LID_HINGE, 0, 0, p.lid);
  inBody.copy(body).invert();
  p.feet.forEach((foot, leg) => {
    bendLeg(leg, foot, ground);
  });
  writeBones(out, offset, bones);
}

/** The hip turns until it points at the ankle, and the shin slides as far out as it takes. */
function bendLeg(leg: number, { right, ahead, lift, turn }: Foot, ground: Ground): void {
  const home = HOMES[leg] ?? { right: 0, ahead: 0 };
  const [hip, shin, foot] = [HIP, SHIN, FOOT].map((part) => boneAt(LEGS + 3 * leg + part)) as [
    THREE.Matrix4,
    THREE.Matrix4,
    THREE.Matrix4,
  ];
  const slope = {
    climb: limit(MOST_TILT, ground(right, ahead + SOLE_M) - ground(right, ahead - SOLE_M)),
    bank: limit(MOST_TILT, ground(right + SOLE_M, ahead) - ground(right - SOLE_M, ahead)),
  };
  slope.climb /= 2 * SOLE_M;
  slope.bank /= 2 * SOLE_M;
  tilt(foot, slope, turn, right, ground(right, ahead) + lift, -ahead);
  foot.multiply(slide.makeTranslation(-home.right, 0, home.ahead));

  ankle.set(home.right, ANKLE_M, -home.ahead).applyMatrix4(foot).applyMatrix4(inBody);
  axle.set(home.right, AXLE_M, -home.ahead);
  ankle.sub(axle);
  const far = ankle.length();
  const [pitch, roll] = [Math.atan2(-ankle.z, -ankle.y), Math.asin(ankle.x / far)];
  const at: Spot = [axle.x, axle.y, axle.z];
  hinge(hip.copy(body), at, -pitch, 0, -roll, [0, 0, 0], "XYZ");
  shin.copy(hip).multiply(slide.makeTranslation(0, LEG_M - far, 0));
}

/** It feels the ground this far ahead and behind, in metres. */
const REACH_M = 0.45;
/** How fast it tilts with the ground, per second. It is heavy. */
const TILT_RATE = 7;
/** How fast it turns lengthwise: at most, and for each radian left. */
const [TURN_RATE, TURN_SHARE] = [2.2, 5];
/** It leans away from a foot in the air, and sinks on the others a little. */
const [SINKS_M, LEANS_M, LEANS] = [0.013, 0.012, 0.014];
/** Speeding up or slowing down by this much tips it by a radian. */
const TIPS = 60;

/** How long it takes to lie down, and to be blown over. */
const [OFF_SECONDS, BLOWN_SECONDS] = [1.1, 0.6];
/** The dead no longer move after this many seconds. */
export const DEATH_SECONDS = Math.max(OFF_SECONDS, BLOWN_SECONDS);
/** Room below the belly of one that lies there. */
const LIES_M = 0.05;
/** How far it pushes its feet out as it goes down. */
const SPREAD_M = 0.28;

const TURN = 2 * Math.PI;
const wrap = (angle: number): number => angle - TURN * Math.round(angle / TURN);

export class Drone implements Actor<Pose> {
  readonly #id: number;
  readonly #gait: Gait;
  #heading: number | undefined;
  #turned = 0;
  #slope: { climb: number; bank: number } | undefined;
  /** Metres per second, and the same a little later. */
  #speed = 0;
  #behind = 0;

  constructor(id: number) {
    this.#id = id;
    this.#gait = droneGait(id);
  }

  get doing(): "walk" | "stand" {
    return this.#gait.walks ? "walk" : "stand";
  }

  get turned(): number {
    return this.#turned;
  }

  /** It has nothing to fire. */
  fire(): void {}

  advance(moved: number, around: Situation, seconds: number): void {
    if (seconds <= 0) return;
    const { heading, ledge, went } = around;
    const before = (this.#heading ?? heading) + this.#turned;
    this.#turn(heading, ledge?.wall, seconds);
    const [sin, cos] = [Math.sin(before), Math.cos(before)];
    const [x, z] = went ? [went.x, went.z] : [moved * sin, -moved * cos];
    const turned = wrap(heading + this.#turned - before);
    const ahead = x * sin - z * cos;
    this.#gait.advance({ right: x * cos + z * sin, ahead, turned }, seconds);

    this.#speed += (ahead / seconds - this.#speed) * Math.min(1, 10 * seconds);
    this.#behind += (this.#speed - this.#behind) * Math.min(1, 6 * seconds);
    // The ground is as seen by the heading that the simulation has.
    const [s, c] = [Math.sin(this.#turned), Math.cos(this.#turned)];
    const ground: Ground = (r, a) => around.ground(r * c + a * s, a * c - r * s);
    const slope = ledge ? { climb: 0, bank: 0 } : incline(ground, REACH_M);
    const now = this.#slope ?? slope;
    const part = Math.min(1, seconds * TILT_RATE);
    this.#slope = {
      climb: now.climb + (slope.climb - now.climb) * part,
      bank: now.bank + (slope.bank - now.bank) * part,
    };
  }

  /** Between two ledges there is only room for it along the trench. */
  #turn(heading: number, wall: number | undefined, seconds: number): void {
    // What stands there does not turn with the way that the simulation has it look.
    if (wall !== undefined)
      this.#turned = wrap(this.#turned - heading + (this.#heading ?? heading));
    this.#heading = heading;
    let wanted = 0;
    if (wall !== undefined) {
      const ways = [wall + TURN / 4, wall - TURN / 4].map((way) => wrap(way - heading));
      // It goes backwards rather than turn round where it does not fit.
      const cost = (way: number) => Math.abs(way) + 1.5 * Math.abs(wrap(way - this.#turned));
      wanted = ways.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    }
    const left = wrap(wanted - this.#turned);
    const most = TURN_RATE * seconds;
    this.#turned = wrap(this.#turned + limit(most, left * Math.min(1, TURN_SHARE * seconds)));
    if (Math.abs(left) < 0.003) this.#turned = wanted;
  }

  pose(): Pose {
    const { climb, bank } = this.#slope ?? { climb: 0, bank: 0 };
    const pose = { up: 0, side: 0, pitch: 0, roll: 0, climb, bank, lid: 0 };
    const feet = this.#gait.feet.map(({ right, ahead, lift, turn }, leg) => {
      const home = HOMES[leg] ?? { right: 0, ahead: 0 };
      const share = Math.min(1, lift / 0.075);
      pose.up -= SINKS_M * share;
      pose.side -= LEANS_M * share * Math.sign(home.right);
      pose.roll += LEANS * share * Math.sign(home.right);
      pose.pitch += LEANS * share * Math.sign(home.ahead);
      return { right, ahead, lift, turn };
    });
    pose.pitch += limit(0.03, (this.#behind - this.#speed) / TIPS);
    return { ...pose, feet };
  }

  /** `off` if it was not hit, but shut down with the last of its people. */
  die({ ground, ledge }: Situation, off = false): (age: number) => Pose {
    const from = this.pose();
    const slope = ledge ? { climb: 0, bank: 0 } : incline(ground, REACH_M, false);
    const goal = off ? shutDown() : destroyed(this.#id);
    const seconds = off ? OFF_SECONDS : BLOWN_SECONDS;
    return (age) => {
      const t = Math.min(1, age / seconds);
      // It goes down slowly at first when the power is gone, and at once when hit.
      const down = off ? step(0, 1, t ** 1.4) : 1 - (1 - t) ** 3;
      const lie = (a: number, b: number) => a + (b - a) * down;
      return {
        up: lie(from.up, goal.up) + (off ? 0 : 0.14 * Math.sin(Math.PI * t)),
        side: lie(from.side, 0),
        pitch: lie(from.pitch, goal.pitch),
        roll: lie(from.roll, goal.roll),
        climb: lie(from.climb, slope.climb),
        bank: lie(from.bank, slope.bank),
        lid: lie(from.lid, goal.lid),
        feet: from.feet.map((foot, leg) => {
          const to = goal.feet[leg] ?? foot;
          return {
            right: lie(foot.right, to.right),
            ahead: lie(foot.ahead, to.ahead),
            lift: lie(foot.lift, to.lift),
            turn: lie(foot.turn, to.turn),
          };
        }),
      };
    };
  }
}

const DOWN_M = LIES_M - BELLY_M;

/** On its belly, with its feet out to the front and to the back. */
function shutDown(): Pose {
  const feet = HOMES.map(({ right, ahead }) => {
    return { right, ahead: ahead + SPREAD_M * Math.sign(ahead), lift: 0, turn: 0 };
  });
  return { up: DOWN_M, side: 0, pitch: 0, roll: 0, climb: 0, bank: 0, lid: 0, feet };
}

/** Fallen on one corner, with its legs every which way and the lid open. */
function destroyed(id: number): Pose {
  const corner = id % HOMES.length;
  const [side, end] = [corner % 2 === 0 ? -1 : 1, corner < 2 ? 1 : -1];
  const feet = HOMES.map(({ right, ahead }, leg) => {
    const [out, away] = [Math.sign(right), Math.sign(ahead)];
    // The leg of that corner is folded under it, and the one across sticks out.
    const spread = leg === corner ? 0.2 : 0.12 + 0.05 * ((id * 7 + leg * 3) % 4);
    return {
      right: right + out * (leg === corner ? 0.16 : 0.07),
      ahead: ahead + away * spread,
      lift: 0,
      turn: out * away * 0.5,
    };
  });
  const [pitch, roll] = [0.1 * end, 0.15 * side];
  return { up: DOWN_M + 0.075, side: 0, pitch, roll, climb: 0, bank: 0, lid: 1.9, feet };
}
