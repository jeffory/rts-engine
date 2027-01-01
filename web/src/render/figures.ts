/** All copies of one model with joints, each in a pose of its own, in one draw call. */

import * as THREE from "three";
import type { Gun, Role } from "../sim/snapshot.ts";
import type { TerrainField } from "../terrain/field.ts";
import { tallness } from "./emerging.ts";
import { prepareInstances, uploadInstances } from "./instances.ts";
import { NUMBERS_PER_BONE } from "./joints.ts";
import type { Slope } from "./place.ts";
import type { Kit } from "./soldier/kit.ts";
import type { Rest } from "./tracks.ts";
import { type Paint, Skeletons, shadowMaterial, unitMaterial } from "./unit-material.ts";

/** What goes on around somebody. */
export interface Situation {
  /** In radians, seen from above. */
  heading: number;
  /** Which way the turret points, or the same as `heading`. */
  aim: number;
  suppressed: boolean;
  pinned: boolean;
  /** Digging or building. */
  working: boolean;
  /** In a trench or a deep crater, where there is no room to lie down. */
  dugIn: boolean;
  /** For those who are in a trench that has one, even if they are on the floor. */
  ledge?: Ledge | undefined;
  /** A low wall that they can get behind. */
  cover?: Cover | undefined;
  /** Something has just gone off next to them. */
  dazed?: boolean;
  /** For those who clear a structure. */
  door?: AtDoor | undefined;
  /** What it does with a gun that has to be set up, and how far that is, from 0 to 1. */
  gun: Gun;
  gunUp: number;
  /** Whether that gun rests on an edge in front of them, or will. */
  rests: boolean;
  /** How much higher the ground is to the right and ahead. */
  ground: (right: number, ahead: number) => number;
  /** How far it was moved in the picture since the last frame, in metres. */
  went?: { x: number; z: number };
  /** Metres from its middle to the edge of the nearest enemy, for those who raise something. */
  prey?: number | undefined;
  /** How it lay last over the banks of trenches, and how high over the ground at its middle. */
  lies?: (Slope & { over: number }) | undefined;
  /** How high over the ground the level is that it keeps to, for those who fly. */
  over?: number;
}

/** What is struck by hand: metres to it, and from the ground to its top. */
export interface Struck {
  away: number;
  high: number;
}

export interface Cover {
  /** The way to it, in the same terms as `heading`. */
  way: number;
  /** Metres to its middle, and from their feet to its top. */
  away: number;
  high: number;
}

/** Where somebody is who clears a structure, as seen from its door. */
export interface AtDoor {
  role: Role;
  /** The way out of it, in the same terms as `heading`. */
  out: number;
  /** Metres to the right of its middle for whoever comes out, and in front of the wall. */
  aside: number;
  before: number;
  /** At its post, along the wall beside it, or neither. */
  at: "post" | "wall" | "away";
  /** Something is about to go off in there. */
  braces: boolean;
}

export interface Ledge {
  /** From 0 on the floor to 1 on the ledge, by the time it takes and by the height. */
  climbed: number;
  up: number;
  /** The way to the wall, in the same terms as `heading`. */
  wall: number;
  /** Whether something drives over their heads. */
  below: boolean;
}

/** Something that somebody has to stand on, in front of a wall. */
export interface Step {
  /** Where that wall is, in metres from them. */
  right: number;
  ahead: number;
  high: number;
}

/** A place as seen from somebody, in metres. */
export interface Around {
  right: number;
  ahead: number;
  high: number;
}

/** Earth that somebody throws: from where, and how fast that goes, in metres per second. */
export interface Scoop extends Around {
  way: Around;
}

/** Where somebody hits the ground who was high over it, and how many seconds after death. */
export interface Crash {
  after: number;
  at: Around;
}

/** What somebody with joints does, in poses of some kind. */
export interface Actor<P> {
  readonly doing: string;
  /** How far they have turned from the way that the simulation says. */
  readonly turned?: number;
  readonly step?: Step | undefined;
  /** It has just fired in some direction, or struck what is there. `away` is in metres. */
  fire(bearing: number, struck?: Struck, away?: number): void;
  /** Which pieces of its kit it wears, for those who have one. */
  readonly wears?: number;
  /** Which of its guns that was, for those who have more than one. */
  readonly barrel?: number;
  /** Where its last blow landed or will, once for each hammer, for those who go by what they strike. */
  readonly landing?: readonly Around[];
  /** Where feet came down since the last frame that are heavy enough to raise dust. */
  readonly treads?: readonly Around[];
  /** What earth it has thrown since the last frame, for those who dig with their arms. */
  readonly scoops?: readonly Scoop[];
  /** Where what it has just thrown leaves it, for those whose gun is an arm or a tail. */
  readonly throws?: Around;
  /** Metres over the level that it keeps to, for those who go up and down in the air. */
  readonly flies?: number;
  /** For those who fall out of the air. Known once it has died. */
  readonly crash?: Crash | undefined;
  /** It begins to throw something by hand, for those who can. */
  throw?(bearing: number, way?: "over" | "under"): void;
  /** `moved` is in metres over the ground, and negative if it went backwards. */
  advance(moved: number, around: Situation, seconds: number): void;
  /** How it holds itself now. Only needed while it is in view. */
  pose(): P;
  /**
   * How it falls, by the seconds since then. `off` if nothing hit it, but it was
   * shut down.
   */
  die(around: Situation, off?: boolean): (age: number) => P;
  /** The same for how it sits down, for those who turn into a building. */
  sit?(around: Situation): (age: number) => P;
}

export interface Standing {
  x: number;
  z: number;
  /** Over the ground. */
  above: number;
  heading: number;
  /** On something level that the ground knows nothing of. */
  level?: boolean;
  /** How it lies, for those on tracks. Then `above` is over that. */
  rest?: Rest | undefined;
}

type Under = (right: number, ahead: number) => number;

interface Shown {
  /** Bones from an earlier copy. */
  ready?: Float32Array | undefined;
  /** How much of it is there. */
  part?: number;
  /** See `Actor`. */
  wears?: number | undefined;
}

export abstract class Figures<P> {
  readonly mesh: THREE.InstancedMesh;
  /** How high one of them is, in metres. */
  readonly tall: number;
  /** Seconds after which the dead no longer move. */
  abstract readonly stillAfter: number;
  protected readonly skeletons: Skeletons;
  /** How much of each copy is there, from 0 to 1. */
  readonly #there: THREE.InstancedBufferAttribute;
  /** Which pieces of its kit each copy wears, if the model has any. */
  readonly #wears: THREE.InstancedBufferAttribute | undefined;

  constructor(
    geometry: THREE.BufferGeometry,
    map: THREE.Texture | null,
    paint: Paint,
    bones: number,
    most: number,
  ) {
    this.tall = tallness(geometry);
    this.skeletons = new Skeletons(most, bones);
    const material = unitMaterial(map, paint, this.skeletons);
    this.mesh = new THREE.InstancedMesh(geometry, material, most);
    this.mesh.customDepthMaterial = shadowMaterial(this.skeletons, paint.shadowTall);
    prepareInstances(this.mesh);
    this.#there = new THREE.InstancedBufferAttribute(new Float32Array(most).fill(1), 1);
    this.#there.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("shown", this.#there);
    if (geometry.hasAttribute("kit")) {
      this.#wears = new THREE.InstancedBufferAttribute(new Float32Array(most), 1);
      this.#wears.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute("wears", this.#wears);
    }
    this.mesh.castShadow = this.mesh.receiveShadow = true;
  }

  /** Finds somebody to play an entity. People may wear different things. */
  abstract cast(id: number, kit?: Kit): Actor<P>;

  /**
   * Puts somebody on the ground. Returns how much higher the ground is around
   * them than where they stand, in their own terms.
   */
  protected abstract settle(
    out: THREE.Matrix4,
    ground: TerrainField,
    standing: Standing,
    pose: P,
  ): Under;

  protected abstract bend(out: Float32Array, offset: number, pose: P, under: Under): void;

  /**
   * Adds a copy, with bones from an earlier one if there are any. Of somebody
   * who comes or goes there is only a part. Returns the number of the copy, or
   * nothing if there is no room.
   */
  show(
    standing: Standing,
    pose: P,
    ground: TerrainField,
    colour: THREE.Color,
    { ready, part = 1, wears = 0 }: Shown = {},
  ): number | undefined {
    const copy = this.mesh.count;
    if (copy === this.mesh.instanceMatrix.count) return undefined;
    const under = this.settle(placed, ground, standing, pose);
    this.mesh.setMatrixAt(copy, placed);
    this.mesh.setColorAt(copy, colour);
    this.#there.setX(copy, part);
    this.#wears?.setX(copy, wears);
    if (ready) this.skeletons.numbers.set(ready, this.skeletons.at(copy));
    else this.bend(this.skeletons.numbers, this.skeletons.at(copy), pose, under);
    this.mesh.count++;
    return copy;
  }

  upload(): void {
    uploadInstances(this.mesh);
    if (this.mesh.count > 0) {
      this.#there.needsUpdate = true;
      if (this.#wears) this.#wears.needsUpdate = true;
    }
    this.skeletons.upload(this.mesh.count);
  }

  /** The bones of a copy, to use again. */
  bonesOf(copy: number): Float32Array {
    return this.skeletons.numbers.slice(this.skeletons.at(copy), this.skeletons.at(copy + 1));
  }

  /** How high over the ground somebody is in a pose, for those who fly. */
  height(_pose: P): number {
    return 0;
  }

  /** Where the muzzle of a copy is in the world. Nothing for those without a gun. */
  muzzle(_copy: number, _barrel?: number): THREE.Vector3 | undefined {
    return undefined;
  }

  /** The same for the hand that throws. */
  hand(_copy: number): THREE.Vector3 | undefined {
    return undefined;
  }

  /** A place around a copy, in the world. */
  beside(copy: number, { right, ahead, high }: Around): THREE.Vector3 {
    this.mesh.getMatrixAt(copy, placed);
    return new THREE.Vector3(right, high, -ahead).applyMatrix4(placed);
  }

  /** Where a bone of a copy takes a point of the model, in the world. */
  protected carried(copy: number, bone: number, [x, y, z]: readonly number[]): THREE.Vector3 {
    const row = (axis: number) => {
      const at = this.skeletons.at(copy) + bone * NUMBERS_PER_BONE + axis * 4;
      const [a = 0, b = 0, c = 0, d = 0] = this.skeletons.numbers.subarray(at, at + 4);
      return a * (x ?? 0) + b * (y ?? 0) + c * (z ?? 0) + d;
    };
    this.mesh.getMatrixAt(copy, placed);
    return new THREE.Vector3(row(0), row(1), row(2)).applyMatrix4(placed);
  }
}

const placed = new THREE.Matrix4();
