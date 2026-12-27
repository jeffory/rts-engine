/** Hand grenades on their way through a door, until they go off. */

import * as THREE from "three";
import { prepareInstances, uploadInstances } from "./instances.ts";
import type { SeenGround } from "./seen-ground.ts";
import { UNDER_RELEASE_SECONDS } from "./soldier/throw-moves.ts";

const MOST = 16;
/** Metres per second over the ground. */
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

interface Point {
  x: number;
  y: number;
  z: number;
}

interface Grenade {
  by: number;
  to: Point;
  /** Where it left the hand, once it has. */
  from: Point | undefined;
  /** Seconds since the throw began, and until it goes off. */
  ago: number;
  fuse: number;
}

export class Grenades {
  readonly object: THREE.InstancedMesh;
  readonly #all: Grenade[] = [];

  constructor(seen: SeenGround) {
    const body = new THREE.CapsuleGeometry(RADIUS_M, 0.09, 3, 8);
    const material = new THREE.MeshStandardMaterial({ color: 0x3c4030, roughness: 0.7 });
    seen.cover(material);
    this.object = new THREE.InstancedMesh(body, material, MOST);
    prepareInstances(this.object);
    this.object.instanceColor?.array.fill(1);
    this.object.castShadow = true;
  }

  clear(): void {
    this.#all.length = 0;
  }

  /** Somebody begins to throw. `to` is on the floor. */
  add(by: number, to: Point, fuse: number): void {
    if (this.#all.length < MOST) this.#all.push({ by, to, from: undefined, ago: 0, fuse });
  }

  /** Those in the air or on the floor now, for tests. */
  get shown(): number {
    return this.object.count;
  }

  /** `handOf` says where the hand is that throws. Nobody has one who has just died. */
  advance(seconds: number, handOf: (entity: number) => Point | undefined): void {
    this.object.count = 0;
    for (const one of this.#all) {
      one.ago += seconds;
      if (one.ago < UNDER_RELEASE_SECONDS) continue;
      one.from ??= handOf(one.by) ?? { ...one.to, y: one.to.y + 1 };
      const at = whereIs(one.from, one.to, one.ago - UNDER_RELEASE_SECONDS);
      const turn = 9 * Math.min(1.4, one.ago - UNDER_RELEASE_SECONDS);
      euler.set(turn, Math.atan2(one.to.x - one.from.x, one.to.z - one.from.z), Math.PI / 2, "YXZ");
      matrix.makeRotationFromEuler(euler).setPosition(at.x, at.y + RADIUS_M, at.z);
      this.object.setMatrixAt(this.object.count++, matrix);
    }
    const left = this.#all.filter(({ ago, fuse }) => ago < fuse);
    this.#all.splice(0, this.#all.length, ...left);
    uploadInstances(this.object);
  }
}
const [matrix, euler] = [new THREE.Matrix4(), new THREE.Euler()];

/** Where one is so many seconds after it has left the hand: in the air, then it hops and rolls. */
export function whereIs(from: Point, to: Point, seconds: number): Point {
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
