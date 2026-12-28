/** What buildings with parts that move have in common. */

import type * as THREE from "three";
import type { Plan, Stage } from "./building-life.ts";
import type { Work } from "./building-work.ts";

/** The ground below a building: a height in its middle, and how it rises along x and z. */
export interface Lie {
  high: number;
  x: number;
  z: number;
}
export interface Spot {
  x: number;
  z: number;
  heading: number;
}

export type Shapes = (name: string) => THREE.BufferGeometry | undefined;
export type Ground = (x: number, z: number) => number;

export interface Earth {
  /** With nothing in it yet. */
  skirt(): THREE.BufferGeometry;
  /** Lays it around the building, from its edge down to the real ground. */
  drape(geometry: THREE.BufferGeometry, grown: number, lie: Lie, ground: Ground, spot: Spot): void;
}

export interface MovingModel {
  readonly geometry: THREE.BufferGeometry;
  readonly bones: number;
  /** After the bones come numbers for how light each is, in as many places. */
  readonly places: number;
  /** From its middle to its edge. */
  readonly rim: number;
  /** How its parts go up and come down. */
  readonly plan: Plan;
  /** Writes the bones of one copy. */
  pose(
    out: Float32Array,
    stage: Stage,
    work: Pick<Work, "seconds" | "worked" | "lift">,
    at?: number,
  ): void;
  /** How it lies on uneven ground. */
  lieOn(ground: Ground, spot?: Spot): Lie;
  /** The earth around it, if it lifts any. */
  readonly earth?: Earth;
}
