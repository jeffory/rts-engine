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
  /** What it stands on, in metres over the floor. */
  high?: number;
}

/** What the light of a lamp falls on: the floor, as far as the walls. */
interface Lit {
  /** From the middle of the floor to the walls. */
  walls: readonly [x: number, z: number];
  /** So far from the lamp nothing is left of it. */
  reach: number;
}

/** By the name of the kind of structure. Those that are not here are empty. */
export const LIGHT: Readonly<Record<string, Lit>> = {
  bunker: { walls: [3.25, 2.25], reach: 4.2 },
};
export const THINGS: Readonly<Record<string, readonly Thing[]>> = {
  bunker: [
    { name: "barrels", x: 3.0, z: -1.8, turn: 0 },
    { name: "cases", x: -3.0, z: -1.9, turn: 180 },
    { name: "rack", x: 3.03, z: 1.7, turn: 0 },
    { name: "cases", x: -3.0, z: 1.9, turn: 180 },
    // On the cases in the front corner, where one sees it from the door.
    { name: "lamp", x: -3.02, z: -1.95, turn: 30, high: 0.72 },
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
  const shapes = things.flatMap(({ name, x, z, turn, high = 0 }) => {
    const shape = shapeOf(name)?.clone();
    const place = new THREE.Matrix4().makeRotationY(-THREE.MathUtils.degToRad(turn));
    return shape ? [shape.applyMatrix4(place.setPosition(x, FLOOR_M + high, z))] : [];
  });
  return mergeGeometries(shapes);
}
/** The top of the planks. */
const FLOOR_M = 0.045;
/** Where the light of a lamp comes from, over its foot. */
const BULB_M = 0.42;
const WARM = new THREE.Color(1, 0.56, 0.2);

/**
 * The light of the lamps on the floor, and the lamps themselves. It is a shape
 * that is added to what is behind it, as one more light would cost something in
 * every pixel of the battle.
 */
export function lightOf(things: readonly Thing[], { walls, reach }: Lit): THREE.BufferGeometry {
  const [w, d] = walls;
  const lamps = things.filter(({ name }) => name === "lamp");
  const floor = new THREE.PlaneGeometry(2 * w, 2 * d, 26, 18).rotateX(-Math.PI / 2);
  floor.translate(0, FLOOR_M + 0.012, 0);
  const at = floor.getAttribute("position");
  const colours = new Float32Array(3 * at.count);
  for (let i = 0; i < at.count; i++) {
    let much = 0;
    for (const { x, z, high = 0 } of lamps) {
      const [up, away] = [high + BULB_M, Math.hypot(at.getX(i) - x, at.getZ(i) - z)];
      const fades = Math.max(0, 1 - away / reach) ** 2;
      much += (fades * up ** 3) / Math.hypot(up, away) ** 3;
    }
    WARM.toArray(colours, 3 * i);
    for (const k of [0, 1, 2]) colours[3 * i + k] = (colours[3 * i + k] ?? 0) * much * FLOOR_LIT;
  }
  floor.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  const bulbs = lamps.map(({ x, z, high = 0 }) => {
    const bulb = new THREE.SphereGeometry(0.11, 8, 6);
    bulb.translate(x, FLOOR_M + high + BULB_M, z);
    const glow = new Float32Array(3 * bulb.getAttribute("position").count);
    for (let i = 0; i < glow.length; i += 3) WARM.toArray(glow, i);
    bulb.setAttribute("color", new THREE.BufferAttribute(glow, 3));
    return bulb;
  });
  return mergeGeometries([floor, ...bulbs]);
}
const FLOOR_LIT = 0.42;

const LAMPLIGHT = new THREE.MeshBasicMaterial({
  ...{ vertexColors: true, transparent: true, depthWrite: false },
  ...{ blending: THREE.AdditiveBlending, fog: false },
});

export class ThingsView {
  readonly object = new THREE.Group();
  readonly ready: Promise<unknown>;
  readonly #kinds = new Map<string, THREE.InstancedMesh[]>();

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
      mesh.castShadow = mesh.receiveShadow = true;
      // Three.js has one material for the shadows of all that have none of their
      // own. Its shader depends on what is drawn before, so there would be another
      // one for these once the first structure stands.
      mesh.customDepthMaterial = new THREE.MeshDepthMaterial();
      const all: THREE.InstancedMesh[] = [mesh];
      const light = LIGHT[kind];
      if (light) all.push(new THREE.InstancedMesh(lightOf(things, light), LAMPLIGHT, MOST_OPEN));
      for (const one of all) {
        prepareInstances(one);
        one.instanceColor?.array.fill(1);
      }
      this.#kinds.set(kind, all);
      this.object.add(...all);
    }
  }

  /** Shows what is in the structures at these places, and nowhere else. */
  show(open: readonly { kind: string; place: THREE.Matrix4 }[]): void {
    const all = [...this.#kinds.values()].flat();
    for (const mesh of all) mesh.count = 0;
    for (const { kind, place } of open) {
      for (const mesh of this.#kinds.get(kind) ?? []) {
        if (mesh.count < MOST_OPEN) mesh.setMatrixAt(mesh.count++, place);
      }
    }
    for (const mesh of all) uploadInstances(mesh);
  }

  /** How many are shown, for tests. */
  get shown(): number {
    return [...this.#kinds.values()].reduce((sum, [mesh]) => sum + (mesh?.count ?? 0), 0);
  }
}
