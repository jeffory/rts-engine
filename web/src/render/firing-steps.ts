/** Wooden steps for gunners who could not see over the edge that their gun is on. */

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { prepareInstances, uploadInstances } from "./instances.ts";

const MOST = 256;
const [WIDE_M, DEEP_M] = [1.3, 1];
const [BOARDS, BOARD_HIGH, GAP_M] = [4, 0.07, 0.025];
const WHITE = new THREE.Color(1, 1, 1);
/** The colour of the boards in trenches, and the shades of these ones. */
const TIMBER = [0.21, 0.155, 0.105] as const;
const SHADES = [1.5, 1.15, 1.35, 1] as const;

export class FiringSteps {
  readonly mesh: THREE.InstancedMesh;
  readonly #matrix = new THREE.Matrix4();
  readonly #up = new THREE.Vector3(0, 1, 0);
  readonly #turn = new THREE.Quaternion();
  readonly #place = new THREE.Vector3();
  readonly #size = new THREE.Vector3();

  /** `wood` is the material of the timber in trenches. */
  constructor(wood: THREE.Material) {
    this.mesh = new THREE.InstancedMesh(stepShape(), wood, MOST);
    prepareInstances(this.mesh);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    for (let i = 0; i < MOST; i++) this.mesh.setColorAt(i, WHITE);
  }

  start(): void {
    this.mesh.count = 0;
  }

  /**
   * Adds one that is `high`, all in metres. Its front is in the middle of the
   * wall at a point, and `way` is the direction to that wall, in radians.
   */
  add(x: number, y: number, z: number, way: number, high: number): void {
    const { mesh } = this;
    if (high <= 0 || mesh.count === MOST) return;
    const back = DEEP_M / 2;
    this.#place.set(x - Math.sin(way) * back, y, z + Math.cos(way) * back);
    this.#turn.setFromAxisAngle(this.#up, -way);
    this.#matrix.compose(this.#place, this.#turn, this.#size.set(1, high, 1));
    mesh.setMatrixAt(mesh.count, this.#matrix);
    mesh.count++;
  }

  finish(): void {
    uploadInstances(this.mesh);
  }
}

/** One metre high, on the ground, with its front towards -z. */
export function stepShape(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const board = (size: [number, number, number], at: [number, number, number]) => {
    const box = new THREE.BoxGeometry(...size).translate(...at);
    const count = box.getAttribute("position").count;
    const shade = SHADES[parts.length % SHADES.length] ?? 1;
    const [r, g, b] = TIMBER.map((value) => value * shade);
    const colours = Float32Array.from({ length: 4 * count }, (_, i) => [r, g, b, 1][i % 4] ?? 1);
    box.setAttribute("color", new THREE.BufferAttribute(colours, 4));
    box.deleteAttribute("uv");
    parts.push(box);
  };
  const deep = DEEP_M / BOARDS;
  for (let i = 0; i < BOARDS; i++) {
    const z = (i + 0.5) * deep - DEEP_M / 2;
    board([WIDE_M, BOARD_HIGH, deep - GAP_M], [0, 1 - BOARD_HIGH / 2, z]);
  }
  // Boards all round, set back a little below the top.
  const [high, inside] = [(1 - BOARD_HIGH) / 3, 0.06];
  for (let i = 0; i < 3; i++) {
    const y = (i + 0.47) * high;
    for (const side of [-1, 1]) {
      const [x, z] = [side * (WIDE_M / 2 - inside), side * (DEEP_M / 2 - inside)];
      board([WIDE_M - 2 * inside, high * 0.94, 0.05], [0, y, z]);
      board([0.05, high * 0.94, DEEP_M - 2 * inside], [x, y, 0]);
    }
  }
  return mergeGeometries(parts);
}
