/** Shows the terrain. Meshes come from a worker and are swapped in as they arrive. */

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { CHUNK, chunkArea } from "../terrain/field.ts";
import type { MeshBatch } from "../terrain/mesh.worker.ts";
import type { ChunkMesh } from "../terrain/mesher.ts";
import { hash } from "../terrain/noise.ts";
import { WIRE_LOOKS } from "../terrain/wire.ts";
import { type Clearing, clearAway, sameClearings } from "./clearings.ts";
import { coilGeometry } from "./coil.ts";
import { Ledges } from "./ledges.ts";
import { OpenRooms } from "./open-rooms.ts";
import { RangeField } from "./range-field.ts";
import { sackGeometry } from "./sack.ts";
import { SeenGround } from "./seen-ground.ts";
import { SmokeField } from "./smoke/field.ts";
import { detailTexture, soilMaterial } from "./soil.ts";

const REBUILT_SECONDS = 1.2;

interface Chunk {
  group: THREE.Group;
  outline: THREE.LineSegments;
  age: number;
  /** Its grass and its stones. */
  loose: readonly THREE.InstancedMesh[];
}

export class TerrainView {
  readonly object = new THREE.Group();
  /** Outlines each chunk, brightest just after it was rebuilt. */
  readonly rebuilt = new THREE.Group();

  readonly ledges = new Ledges();
  readonly #detail = detailTexture();
  /** Painted on the ground. */
  readonly ranges = new RangeField();
  /** Where smoke ends. */
  readonly smoke = new SmokeField();
  readonly seen = new SeenGround(this.#detail);
  /** Inside structures that one looks into there is a floor instead of the ground. */
  readonly rooms = new OpenRooms();
  readonly soil = soilMaterial(this.#detail, this.ranges, this.smoke, this.rooms);
  readonly wood = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });

  readonly #chunkRoot = new THREE.Group();
  readonly #worker = new Worker(new URL("../terrain/mesh.worker.ts", import.meta.url), {
    type: "module",
  });
  readonly #chunks: Chunk[] = [];
  #clearings: readonly Clearing[] = [];
  readonly #straw = new THREE.MeshStandardMaterial({ color: 0x93845a, roughness: 1 });
  readonly #stone = new THREE.MeshStandardMaterial({
    color: 0x7a7264,
    roughness: 1,
    flatShading: true,
  });
  readonly #steel = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.25,
    side: THREE.DoubleSide,
  });
  /**
   * Three.js has one material for all shadows. With that it would look for a program
   * again whenever ground follows on stones, so twice for each chunk in every frame.
   */
  readonly #stoneShade = new THREE.MeshDepthMaterial();
  readonly #tuft = tuftGeometry();
  readonly #pebble = stoneGeometry();
  readonly #sack = sackGeometry();
  readonly #coils = WIRE_LOOKS.map((look) => ({ look, shape: coilGeometry(look) }));
  #size = 0;
  #sent = 0;
  #shown = 0;

  constructor() {
    this.rebuilt.visible = false;
    for (const material of [this.soil, this.wood, this.#straw, this.#stone, this.#steel]) {
      this.seen.cover(material);
    }
    this.object.add(this.#chunkRoot, this.#specks());
    this.#worker.onmessage = ({ data }: MessageEvent<MeshBatch>) => this.#show(data);
    this.#worker.onerror = (event) => console.error(`terrain worker: ${event.message}`);
  }

  /** True once every patch sent so far is on screen. */
  get settled(): boolean {
    return this.#sent === this.#shown;
  }

  /** Takes the buffer over. */
  update(patch: ArrayBuffer): void {
    this.#sent++;
    this.#worker.postMessage(patch, [patch]);
  }

  /**
   * What is seen, and the outlines of rebuilt chunks, which fade. `elapsed` is
   * the time of the battle.
   */
  advance(seconds: number, elapsed: number): void {
    this.seen.advance(seconds, elapsed);
    if (!this.rebuilt.visible) return;
    for (const chunk of this.#chunks) {
      chunk.age += seconds;
      const heat = Math.max(0, 1 - chunk.age / REBUILT_SECONDS);
      const material = chunk.outline.material as THREE.LineBasicMaterial;
      material.color.setRGB(0.15 + heat, 0.15 + heat * 0.35, 0.15);
    }
  }

  /**
   * One of each thing that only some chunks have, too small to see. They are
   * always drawn, so that their shaders are compiled while the page loads and
   * not when the first trench comes into view, where it would cost a frame.
   */
  #specks(): THREE.Group {
    const wood = new THREE.BufferGeometry();
    wood.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
    wood.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(9), 3));
    wood.setAttribute("color", new THREE.BufferAttribute(new Uint8Array(12), 4, true));
    const none = new Float32Array(16);
    const specks = new THREE.Group();
    const grass = instances(this.#tuft, this.#straw, none);
    grass.receiveShadow = true;
    specks.add(shadowed(new THREE.Mesh(wood, this.wood)), grass);
    specks.add(this.#stones(none));
    specks.add(shadowed(instances(this.#sack, this.wood, none, new Float32Array(3))));
    for (const { shape } of this.#coils) specks.add(shadowed(instances(shape, this.#steel, none)));
    for (const speck of specks.children) speck.frustumCulled = false;
    return specks;
  }

  #stones(matrices: Float32Array): THREE.InstancedMesh {
    const stones = shadowed(instances(this.#pebble, this.#stone, matrices));
    stones.customDepthMaterial = this.#stoneShade;
    return stones;
  }

  #show({ size, patches, chunks }: MeshBatch): void {
    this.#shown += patches;
    if (size !== this.#size) this.#layOut(size);
    for (const mesh of chunks) this.#replace(mesh);
  }

  /** Nothing grows or lies there from now on. Call it as often as you like. */
  makeWay(clearings: readonly Clearing[]): void {
    if (sameClearings(this.#clearings, clearings)) return;
    this.#clearings = clearings;
    this.#chunks.forEach((chunk, i) => {
      this.#clear(i, chunk);
    });
  }

  #clear(index: number, { loose }: Chunk): void {
    const { x0, z0 } = chunkArea(index, this.#size);
    const here = this.#clearings.filter(({ x, z, radius }) => {
      const [dx, dz] = [x - x0 - CHUNK / 2, z - z0 - CHUNK / 2];
      return Math.max(Math.abs(dx), Math.abs(dz)) < CHUNK / 2 + radius;
    });
    if (here.length === 0) return;
    for (const { instanceMatrix } of loose) {
      if (clearAway(instanceMatrix.array as Float32Array, here)) instanceMatrix.needsUpdate = true;
    }
  }

  #layOut(size: number): void {
    this.#size = size;
    for (const { group, outline } of this.#chunks) {
      clear(group);
      outline.geometry.dispose();
      (outline.material as THREE.Material).dispose();
    }
    this.#chunks.length = 0;
    this.ledges.clear();
    this.#chunkRoot.clear();
    this.rebuilt.clear();
    for (let i = 0; i < (size / CHUNK) ** 2; i++) {
      const box = new THREE.EdgesGeometry(new THREE.BoxGeometry(CHUNK - 0.6, 0.1, CHUNK - 0.6));
      const material = new THREE.LineBasicMaterial({ depthTest: false, transparent: true });
      const outline = new THREE.LineSegments(box, material);
      const group = new THREE.Group();
      this.#chunks.push({ group, outline, age: REBUILT_SECONDS, loose: [] });
      this.#chunkRoot.add(group);
      this.rebuilt.add(outline);
    }
  }

  #replace(mesh: ChunkMesh): void {
    const chunk = this.#chunks[mesh.chunk];
    if (!chunk) return;
    clear(chunk.group);
    chunk.age = 0;
    this.ledges.replace(mesh.chunk, mesh.ledge);

    const { position, normal, soil, cover, index } = mesh.ground;
    const ground = new THREE.BufferGeometry();
    ground.setAttribute("position", new THREE.BufferAttribute(position, 3));
    ground.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
    ground.setAttribute("soil", new THREE.BufferAttribute(soil, 4, true));
    ground.setAttribute("cover", new THREE.BufferAttribute(cover, 4, true));
    ground.setIndex(new THREE.BufferAttribute(index, 1));
    ground.computeBoundingSphere();
    chunk.group.add(shadowed(new THREE.Mesh(ground, this.soil)));

    if (mesh.timber.index.length > 0) {
      const timber = new THREE.BufferGeometry();
      timber.setAttribute("position", new THREE.BufferAttribute(mesh.timber.position, 3));
      timber.setAttribute("normal", new THREE.BufferAttribute(mesh.timber.normal, 3));
      timber.setAttribute("color", new THREE.BufferAttribute(mesh.timber.colour, 4, true));
      timber.setIndex(new THREE.BufferAttribute(mesh.timber.index, 1));
      chunk.group.add(shadowed(new THREE.Mesh(timber, this.wood)));
    }

    const grass = instances(this.#tuft, this.#straw, mesh.grass);
    grass.receiveShadow = true;
    chunk.loose = [grass, this.#stones(mesh.stones)];
    chunk.group.add(...chunk.loose);
    this.#clear(mesh.chunk, chunk);
    const { place, tone } = mesh.sacks;
    if (place.length > 0) {
      chunk.group.add(shadowed(instances(this.#sack, this.wood, place, tone)));
    }
    for (const { look, shape } of this.#coils) {
      const wire = mesh.wire[look];
      if (wire.length > 0) chunk.group.add(shadowed(instances(shape, this.#steel, wire)));
    }

    const { x0, z0 } = chunkArea(mesh.chunk, this.#size);
    const height = ground.boundingSphere?.center.y ?? 0;
    chunk.outline.position.set(x0 + CHUNK / 2, height, z0 + CHUNK / 2);
  }
}

function shadowed<T extends THREE.Object3D>(object: T): T {
  object.castShadow = object.receiveShadow = true;
  return object;
}

function instances(
  shape: THREE.BufferGeometry,
  material: THREE.Material,
  matrices: Float32Array,
  tones?: Float32Array,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(shape, material, 0);
  mesh.count = matrices.length / 16;
  mesh.instanceMatrix = new THREE.InstancedBufferAttribute(matrices, 16);
  if (tones) mesh.instanceColor = new THREE.InstancedBufferAttribute(tones, 3);
  mesh.visible = mesh.count > 0;
  return mesh;
}

/** Frees the GPU memory of a chunk that is about to be replaced. */
function clear(group: THREE.Group): void {
  for (const child of group.children) {
    if (child instanceof THREE.InstancedMesh) child.dispose();
    else if (child instanceof THREE.Mesh) child.geometry.dispose();
  }
  group.clear();
}

function tuftGeometry(): THREE.BufferGeometry {
  const blades = Array.from({ length: 7 }, (_, i) =>
    new THREE.ConeGeometry(0.022, 0.45, 3, 1, true)
      .translate(0, 0.25, 0)
      .rotateX(0.45 * (hash(i, 1) - 0.3))
      .rotateY(i * 1.05)
      .translate((hash(i, 2) - 0.5) * 0.35, 0, (hash(i, 3) - 0.5) * 0.35),
  );
  return mergeGeometries(blades);
}

/** A lump with uneven faces, so scattered stones do not look like dice. */
function stoneGeometry(): THREE.BufferGeometry {
  const stone = new THREE.IcosahedronGeometry(0.36, 1);
  const position = stone.getAttribute("position");
  const point = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    const key = Math.round(point.x * 40) * 31 + Math.round(point.y * 40);
    point.multiplyScalar(0.62 + 0.6 * hash(key, Math.round(point.z * 40)));
    position.setXYZ(i, point.x * 1.15, point.y * 0.85, point.z);
  }
  stone.computeVertexNormals();
  return stone;
}
