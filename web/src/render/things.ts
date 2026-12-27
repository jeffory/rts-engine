/**
 * What lies about inside structures. One sees it while their roof is away, and
 * nobody else knows of it, so it stands where nobody ever does.
 */

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { prepareInstances, uploadInstances } from "./instances.ts";
import type { SeenGround } from "./seen-ground.ts";

/** A mesh in `bunker_things.glb` by its name, and where its middle is in the structure. */
export interface Thing {
  name: "barrels" | "rack" | "cases" | "bunk" | "table" | "lamp";
  /** In metres. The front is towards -z. */
  x: number;
  z: number;
  /** In degrees, seen from above. */
  turn: number;
}

/** By the name of the kind of structure. Those that are not here are empty. */
export const THINGS: Readonly<Record<string, readonly Thing[]>> = {
  bunker: [
    { name: "barrels", x: 3.0, z: -1.8, turn: 0 },
    { name: "cases", x: -3.0, z: -1.9, turn: 180 },
    { name: "rack", x: 3.03, z: 1.7, turn: 0 },
    { name: "cases", x: -3.0, z: 1.9, turn: 180 },
    { name: "lamp", x: -2.3, z: 2.2, turn: 30 },
    // Between those who look out to the front and those who come in.
    { name: "table", x: -1.05, z: -0.95, turn: 0 },
    { name: "bunk", x: 1.4, z: -0.95, turn: 0 },
  ],
};

/** No battle has more open structures of one kind. */
const MOST_OPEN = 32;

const FILES = import.meta.glob<string>("../models/bunker_things.glb", {
  query: "?url",
  import: "default",
  eager: true,
});

/** Everything in a structure as one shape. */
export function furnished(
  things: readonly Thing[],
  shapeOf: (name: string) => THREE.BufferGeometry | undefined,
): THREE.BufferGeometry {
  const shapes = things.flatMap(({ name, x, z, turn }) => {
    const shape = shapeOf(name)?.clone();
    const place = new THREE.Matrix4().makeRotationY(-THREE.MathUtils.degToRad(turn));
    return shape ? [shape.applyMatrix4(place.setPosition(x, FLOOR_M, z))] : [];
  });
  return mergeGeometries(shapes);
}
/** The top of the planks. */
const FLOOR_M = 0.045;

export class ThingsView {
  readonly object = new THREE.Group();
  readonly ready: Promise<unknown>;
  readonly #kinds = new Map<string, THREE.InstancedMesh>();

  constructor(seen: SeenGround) {
    this.ready = this.#load(seen);
  }

  async #load(seen: SeenGround): Promise<void> {
    const file = await new GLTFLoader().loadAsync(Object.values(FILES)[0] ?? "");
    const meshOf = (name: string) => file.scene.getObjectByName(name) as THREE.Mesh | undefined;
    const material = meshOf("table")?.material as THREE.MeshStandardMaterial;
    material.metalness = 0;
    material.roughness = 0.9;
    seen.cover(material);
    for (const [kind, things] of Object.entries(THINGS)) {
      const shape = furnished(things, (name) => meshOf(name)?.geometry);
      const mesh = new THREE.InstancedMesh(shape, material, MOST_OPEN);
      prepareInstances(mesh);
      mesh.instanceColor?.array.fill(1);
      mesh.castShadow = mesh.receiveShadow = true;
      this.#kinds.set(kind, mesh);
      this.object.add(mesh);
    }
  }

  /** Shows what is in the structures at these places, and nowhere else. */
  show(open: readonly { kind: string; place: THREE.Matrix4 }[]): void {
    for (const mesh of this.#kinds.values()) mesh.count = 0;
    for (const { kind, place } of open) {
      const mesh = this.#kinds.get(kind);
      if (mesh && mesh.count < MOST_OPEN) mesh.setMatrixAt(mesh.count++, place);
    }
    for (const mesh of this.#kinds.values()) uploadInstances(mesh);
  }

  /** How many are shown, for tests. */
  get shown(): number {
    return [...this.#kinds.values()].reduce((sum, { count }) => sum + count, 0);
  }
}
