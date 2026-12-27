/**
 * What is thrown by hand: a can of smoke, or a grenade. It leaves the hand, flies,
 * and a grenade lies there until it goes off. The simulation only says who throws
 * something where, when it comes down and when it goes off.
 */

import * as THREE from "three";
import { type BattleEvent, Thrown } from "../sim/snapshot.ts";
import { prepareInstances, uploadInstances } from "./instances.ts";
import type { SeenGround } from "./seen-ground.ts";
import { RELEASE_SECONDS, UNDER_RELEASE_SECONDS } from "./soldier/throw-moves.ts";

const MOST = 64;
/** A low throw through a door: metres per second over the ground. */
const SPEED = 6.5;
const GRAVITY = 9.8;
/** Of what is left after the flight, it hops this far and this long, one after the other. */
const HOPS = [
  { metres: 0.45, seconds: 0.26 },
  { metres: 0.2, seconds: 0.14 },
] as const;
const ROLLS = { metres: 0.35, seconds: 0.6 };
/** Lies on its side. */
const RADIUS_M = 0.055;
/** In the open it is drawn larger than life, or nobody would see it. */
const LARGE = 2.2;
/** So much higher than it has to, because a flat one is hard to see. */
const HIGHER_M = 1.1;
/** Into a trench it drops this fast once it is over the edge, in metres per second. */
const DROPS = 8;
/** In the open it hops where it is, so that it lies where it goes off. */
const HOP = { metres: 0.16, seconds: 0.3 };
const TRAIL_M = 0.22;

const COLOURS = { [Thrown.Smoke]: 0x6f6d62, [Thrown.Grenade]: 0x4d523c, [Thrown.Inside]: 0x3c4030 };

export interface Point {
  x: number;
  y: number;
  z: number;
}

type Told = BattleEvent & { type: "throw" };

export interface Flying {
  event: Told;
  /** Whether somebody of the player's threw it. */
  own: boolean;
  /** Where it lies in the end, and how high the ground around that is. */
  to: Point;
  rim: number;
  /** Where it left the hand, once it has. */
  from: Point | undefined;
  /** Seconds since the throw began. */
  ago: number;
  /** Where the last bit of its trail is. */
  trail: Point | undefined;
}

/** What it needs to know, and whom it tells. */
export interface Surroundings {
  /** Where the hand is that throws, unless nobody sees it. */
  handOf(entity: number): Point | undefined;
  /** How high the slit is that somebody stands at who is inside. */
  slitAt(x: number, z: number): number | undefined;
  /** A bit of the thread behind something in the air. */
  trail(at: Point, smoke: boolean): void;
  /** Smoke has come down. */
  pops(at: Point): void;
}

export class ThrownThings {
  readonly object = new THREE.Group();
  /** Those that are on their way or lie there. */
  readonly all: Flying[] = [];
  readonly #things: THREE.InstancedMesh;
  readonly #lights: THREE.InstancedMesh;

  constructor(seen: SeenGround) {
    const body = new THREE.CapsuleGeometry(RADIUS_M, 0.09, 3, 8);
    const material = new THREE.MeshStandardMaterial({ roughness: 0.65 });
    seen.cover(material);
    this.#things = new THREE.InstancedMesh(body, material, MOST);
    this.#things.castShadow = true;
    const glow = new THREE.MeshBasicMaterial({ toneMapped: false, fog: false });
    this.#lights = new THREE.InstancedMesh(new THREE.SphereGeometry(0.1, 8, 6), glow, MOST);
    for (const mesh of [this.#things, this.#lights]) {
      prepareInstances(mesh);
      this.object.add(mesh);
    }
  }

  clear(): void {
    this.all.length = 0;
  }

  /** Somebody begins to throw. `to` is on the ground or on the floor. */
  add(event: Told, own: boolean, to: Point, rim = to.y): void {
    if (this.all.length === MOST) this.all.shift();
    this.all.push({ event, own, to, rim, from: undefined, ago: 0, trail: undefined });
  }

  /** How many are seen now, for tests. */
  get shown(): number {
    return this.#things.count;
  }

  advance(seconds: number, around: Surroundings): void {
    this.#things.count = this.#lights.count = 0;
    for (const one of this.all) {
      const before = one.ago;
      one.ago += seconds;
      const { event, to, ago } = one;
      if (ago >= event.seconds && before < event.seconds && event.what === Thrown.Smoke) {
        around.pops(to);
      }
      if (ago < releaseOf(event) || ago >= endOf(event)) continue;
      // Nobody has seen who threw it, so it is seen when it lies there.
      if (event.entity < 0 && ago < event.seconds) continue;
      const { x, z } = event;
      one.from ??= around.handOf(event.entity) ?? { x, y: around.slitAt(x, z) ?? to.y + 1.5, z };
      this.#draw(one, one.from, around);
    }
    const left = this.all.filter(({ ago, event }) => ago < endOf(event));
    this.all.splice(0, this.all.length, ...left);
    uploadInstances(this.#things);
    uploadInstances(this.#lights);
  }

  #draw(one: Flying, from: Point, around: Surroundings): void {
    const { event, to, rim, ago } = one;
    const since = ago - releaseOf(event);
    const [inside, air] = [event.what === Thrown.Inside, event.seconds - releaseOf(event)];
    const at = inside ? lowThrow(from, to, since) : highThrow(from, to, since, air, rim);
    const large = inside ? 1 : LARGE;
    const turn = inside ? 9 * Math.min(1.4, since) : 13 * Math.min(air, since);
    euler.set(turn, Math.atan2(to.x - from.x, to.z - from.z), Math.PI / 2, "YXZ");
    matrix.makeRotationFromEuler(euler).scale(scale.setScalar(large));
    matrix.setPosition(at.x, at.y + RADIUS_M * large, at.z);
    this.#things.setMatrixAt(this.#things.count, matrix);
    this.#things.setColorAt(this.#things.count++, colour.setHex(COLOURS[event.what]));
    if (inside) return;
    if (since < air) this.#trail(one, from, at, around);
    else if (event.what === Thrown.Grenade) this.#blink(one, at);
  }

  /** A thread behind it, so that the eye can follow it. */
  #trail(one: Flying, from: Point, at: Point, around: Surroundings): void {
    const last = one.trail ?? from;
    const way = { x: at.x - last.x, y: at.y - last.y, z: at.z - last.z };
    const far = Math.hypot(way.x, way.y, way.z);
    const steps = Math.floor(far / TRAIL_M);
    for (let i = 1; i <= steps; i++) {
      const share = (i * TRAIL_M) / far;
      one.trail = {
        x: last.x + way.x * share,
        y: last.y + way.y * share,
        z: last.z + way.z * share,
      };
      around.trail(one.trail, one.event.what === Thrown.Smoke);
    }
  }

  /** A light on it that blinks faster and faster until it goes off. */
  #blink({ event, ago, own }: Flying, at: Point): void {
    if (Math.sin(18 / (event.bursts - ago + 0.25)) < -0.2) return;
    matrix.makeTranslation(at.x, at.y + 0.25, at.z);
    this.#lights.setMatrixAt(this.#lights.count, matrix);
    this.#lights.setColorAt(this.#lights.count++, own ? WARM : HOT);
  }
}

const [matrix, euler, scale] = [new THREE.Matrix4(), new THREE.Euler(), new THREE.Vector3()];
const colour = new THREE.Color();
const HOT = new THREE.Color(0xff5a2c).multiplyScalar(2.2);
const WARM = new THREE.Color(0xffc46b).multiplyScalar(1.6);

export const releaseOf = ({ what }: Pick<Told, "what">): number =>
  what === Thrown.Inside ? UNDER_RELEASE_SECONDS : RELEASE_SECONDS;
/** Nothing is left to see of a can once the smoke comes out of it. */
const endOf = ({ what, seconds, bursts }: Told): number =>
  what === Thrown.Smoke ? seconds : bursts;

/**
 * Where something is that lands after `air` seconds, so many seconds after it has
 * left the hand. It comes over the ground around that place, and not through it.
 */
export function highThrow(from: Point, to: Point, seconds: number, air: number, rim = to.y): Point {
  if (seconds >= air) {
    const t = (seconds - air) / HOP.seconds;
    return { ...to, y: to.y + (t < 1 ? 4 * HOP.metres * t * (1 - t) : 0) };
  }
  const over = Math.max(air / 2, air - (rim - to.y) / DROPS);
  if (seconds >= over) {
    return { ...to, y: rim + ((to.y - rim) * (seconds - over)) / (air - over) };
  }
  const t = seconds / over;
  const rise = (GRAVITY / 2) * over ** 2 * t * (1 - t) + HIGHER_M * Math.sin(Math.PI * t);
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (rim - from.y) * t + rise,
    z: from.z + (to.z - from.z) * t,
  };
}

/** The same for one that is thrown in from right outside: it hops and rolls on. */
export function lowThrow(from: Point, to: Point, seconds: number): Point {
  const [dx, dz] = [to.x - from.x, to.z - from.z];
  const far = Math.max(0.01, Math.hypot(dx, dz));
  const at = (metres: number, y: number): Point => ({
    x: from.x + (dx * metres) / far,
    y,
    z: from.z + (dz * metres) / far,
  });
  const flight = far / SPEED;
  if (seconds < flight) {
    const rise = (to.y - from.y) / flight + (GRAVITY * flight) / 2;
    return at(SPEED * seconds, from.y + rise * seconds - (GRAVITY * seconds ** 2) / 2);
  }
  let [left, gone] = [seconds - flight, far];
  for (const { metres, seconds: long } of HOPS) {
    if (left < long) {
      return at(gone + (metres * left) / long, to.y + (GRAVITY / 2) * left * (long - left));
    }
    left -= long;
    gone += metres;
  }
  const rolled = Math.min(1, left / ROLLS.seconds);
  return at(gone + ROLLS.metres * rolled * (2 - rolled), to.y);
}
