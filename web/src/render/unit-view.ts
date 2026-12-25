/** Draws every soldier and vehicle, one instanced mesh per kind of model. */

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Frame } from "../sim/interpolator.ts";
import type { UnitKind } from "../sim/module.ts";
import { isDigging, kindIn, ownerIn } from "../sim/snapshot.ts";
import type { TerrainField } from "../terrain/field.ts";
import { prepareInstances, uploadInstances } from "./instances.ts";

const MAX_PER_MODEL = 1024;
const TEAM_COLOURS = [0x3f8ba6, 0xb8402a] as const;

interface Look {
  /** File name in `src/models`. */
  model: string;
  /** Half the distance between the points it rests on. 0 stays upright. */
  footing: number;
  /** Team paint covers upper surfaces above this height, in metres... */
  paintFrom: number;
  /** ...and within this distance of the middle, so vehicles get a stripe. */
  paintWidth: number;
  /** Evens out how light or dark the generated textures came out. */
  brightness: number;
}

const LOOKS: Record<string, Look> = {
  engineer_squad: { model: "engineer", footing: 0, paintFrom: 1.4, paintWidth: 1, brightness: 1.5 },
  rifle_squad: { model: "rifleman", footing: 0, paintFrom: 1.4, paintWidth: 1, brightness: 1.6 },
  light_vehicle: {
    model: "light_vehicle",
    footing: 1.4,
    paintFrom: 1.2,
    paintWidth: 0.42,
    brightness: 0.62,
  },
  heavy_vehicle: {
    model: "heavy_vehicle",
    footing: 2,
    paintFrom: 1.4,
    paintWidth: 0.55,
    brightness: 1.6,
  },
};
const UNKNOWN: Look = { model: "", footing: 0, paintFrom: 1, paintWidth: 1, brightness: 1 };

const FILES = import.meta.glob<string>("../models/*.glb", {
  query: "?url",
  import: "default",
  eager: true,
});

/**
 * How fast things move up and down on screen, in metres per second, on top of
 * what following a slope takes. The simulation has no heights for entities, so
 * climbing out of a trench would otherwise be a jump.
 */
const CLIMB_RATE = 4;
/** Shadows reach into view from things this far outside it. */
const SHADOW_REACH_M = 8;

interface Walker {
  x: number;
  y: number;
  z: number;
  seen: number;
}

export class UnitView {
  readonly object = new THREE.Group();
  /** Resolves when every model has loaded. */
  readonly ready: Promise<unknown>;

  readonly #kinds: () => readonly UnitKind[];
  readonly #meshes = new Map<string, THREE.InstancedMesh>();
  readonly #walkers = new Map<number, Walker>();
  readonly #colours = TEAM_COLOURS.map((hex) => new THREE.Color(hex));
  readonly #frustum = new THREE.Frustum();
  readonly #sphere = new THREE.Sphere();
  readonly #matrix = new THREE.Matrix4();
  #frame = 0;
  #seconds = 0;

  constructor(kinds: () => readonly UnitKind[]) {
    this.#kinds = kinds;
    const marker = new THREE.CapsuleGeometry(0.45, 0.9, 3, 8).translate(0, 0.9, 0);
    this.#add("", marker, new THREE.MeshStandardMaterial());
    const loader = new GLTFLoader();
    this.ready = Promise.all(
      Object.values(LOOKS).map(async (look) => {
        const { model } = look;
        const file = await loader.loadAsync(FILES[`../models/${model}.glb`] ?? model);
        const mesh = file.scene.getObjectByProperty("isMesh", true) as THREE.Mesh;
        const { map } = mesh.material as THREE.MeshStandardMaterial;
        this.#add(model, mesh.geometry, unitMaterial(map, look));
      }),
    );
  }

  update(frame: Frame, seconds: number, ground: TerrainField, lens: THREE.Camera): void {
    this.#frame++;
    this.#seconds += seconds;
    this.#matrix.multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse);
    this.#frustum.setFromProjectionMatrix(this.#matrix);
    for (const mesh of this.#meshes.values()) mesh.count = 0;

    const kinds = this.#kinds();
    for (let i = 0; i < frame.count; i++) {
      const packed = frame.packed[i] ?? 0;
      const [x, z, owner] = [frame.x[i] ?? 0, frame.z[i] ?? 0, ownerIn(packed)];
      const heading = frame.heading[i] ?? 0;
      const drop = this.#ease(frame.ids[i] ?? 0, x, ground.heightAt(x, z), z, seconds);
      const y = ground.heightAt(x, z) + drop;
      this.#sphere.center.set(x, y, z);
      this.#sphere.radius = SHADOW_REACH_M;
      if (!this.#frustum.intersectsSphere(this.#sphere)) continue;

      const look = LOOKS[kinds[kindIn(packed)]?.name ?? ""] ?? UNKNOWN;
      const mesh = this.#meshes.get(look.model) ?? this.#meshes.get("");
      if (!mesh || mesh.count === MAX_PER_MODEL) continue;
      place(this.#matrix, ground, look.footing, heading, x, drop, z);
      if (isDigging(packed)) swing(this.#matrix, this.#seconds, frame.ids[i] ?? 0);
      mesh.setMatrixAt(mesh.count, this.#matrix);
      const colour = this.#colours[owner % this.#colours.length];
      if (colour) mesh.setColorAt(mesh.count, colour);
      mesh.count++;
    }
    for (const mesh of this.#meshes.values()) uploadInstances(mesh);
    for (const [id, walker] of this.#walkers) {
      if (walker.seen !== this.#frame) this.#walkers.delete(id);
    }
  }

  /** How far above the ground to draw something so that it never jumps. */
  #ease(id: number, x: number, ground: number, z: number, seconds: number): number {
    let walker = this.#walkers.get(id);
    if (!walker) {
      walker = { x, y: ground, z, seen: 0 };
      this.#walkers.set(id, walker);
    }
    const moved = Math.hypot(x - walker.x, z - walker.z);
    const most = moved * 1.2 + CLIMB_RATE * seconds;
    walker.y += Math.max(-most, Math.min(most, ground - walker.y));
    [walker.x, walker.z, walker.seen] = [x, z, this.#frame];
    return walker.y - ground;
  }

  #add(name: string, geometry: THREE.BufferGeometry, material: THREE.Material): void {
    const mesh = new THREE.InstancedMesh(geometry, material, MAX_PER_MODEL);
    prepareInstances(mesh);
    mesh.castShadow = mesh.receiveShadow = true;
    this.#meshes.set(name, mesh);
    this.object.add(mesh);
  }
}

const [side, up, back] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/** Stands something on the ground, tilted to match the slope if it has a footing. */
function place(
  out: THREE.Matrix4,
  ground: TerrainField,
  footing: number,
  heading: number,
  x: number,
  above: number,
  z: number,
): void {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  // Facing is -back, and north is -z.
  back.set(-sin, 0, cos);
  side.set(cos, 0, sin);
  let y = ground.heightAt(x, z);
  if (footing > 0) {
    const at = (dx: number, dz: number) => ground.heightAt(x + dx * footing, z + dz * footing);
    const [front, rear] = [at(sin, -cos), at(-sin, cos)];
    const [left, right] = [at(-cos, -sin), at(cos, sin)];
    back.y = (rear - front) / (2 * footing);
    side.y = (right - left) / (2 * footing);
    y = (front + rear + left + right) / 4;
  }
  up.crossVectors(back, side).normalize();
  side.crossVectors(up, back).normalize();
  back.crossVectors(side, up);
  out.makeBasis(side, up, back).setPosition(x, y + above, z);
}

/** Bends a digger forward and back. The models have no joints to move. */
function swing(matrix: THREE.Matrix4, seconds: number, id: number): void {
  const stroke = Math.sin(seconds * 5 + id * 1.7);
  bend.makeRotationX(-0.2 - 0.24 * stroke).setPosition(0, -0.06 * stroke, 0);
  matrix.multiply(bend);
}
const bend = new THREE.Matrix4();

/** The model's own texture, with team paint on upper surfaces. */
function unitMaterial(
  map: THREE.Texture | null,
  { paintFrom, paintWidth, brightness }: Look,
): THREE.Material {
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.9, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vPaint;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vPaint = smoothstep(0.25, 0.6, normal.y) * step(${paintFrom.toFixed(2)}, position.y)
          * step(abs(position.x), ${paintWidth.toFixed(2)});`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vPaint;")
      .replace(
        "#include <color_fragment>",
        `float worn = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
        // Paint that has worn through where the texture is dark or rusty.
        vec3 paint = vColor.rgb * (0.35 + worn * 3.2);
        diffuseColor.rgb = mix(diffuseColor.rgb * ${brightness.toFixed(2)}, paint, 0.06 + 0.76 * vPaint);`,
      );
  };
  // Three.js would otherwise share one program between different looks.
  material.customProgramCacheKey = () => `unit ${paintFrom} ${paintWidth} ${brightness}`;
  return material;
}
