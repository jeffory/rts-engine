/** Draws every soldier and vehicle, one instanced mesh per kind of model. */

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Frame } from "../sim/interpolator.ts";
import type { UnitKind, WeaponKind } from "../sim/module.ts";
import {
  type BattleEvent,
  isInside,
  isPinned,
  isSuppressed,
  isWorking,
  kindIn,
  ownerIn,
  weaponIn,
} from "../sim/snapshot.ts";
import type { TerrainField } from "../terrain/field.ts";
import { prepareInstances, uploadInstances } from "./instances.ts";

const MAX_PER_MODEL = 1024;
export const TEAM_COLOURS = [0x3f8ba6, 0xb8402a] as const;

interface Look {
  /** File name in `src/models`. */
  model: string;
  body: "soldier" | "vehicle" | "beast";
  /** Half the distance between the points it rests on. 0 stays upright. */
  footing: number;
  /** Team paint covers upper surfaces above this height, in metres... */
  paintFrom: number;
  /** ...and within this distance of the middle, so vehicles get a stripe. */
  paintWidth: number;
  /** Evens out how light or dark the generated textures came out. */
  brightness: number;
}

const soldier = (model: string, brightness: number): Look => {
  return { model, body: "soldier", footing: 0, paintFrom: 1.4, paintWidth: 1, brightness };
};
const RIFLEMAN = soldier("rifleman", 1.6);
/** Those who carry one of these look the part, whatever squad they are in. */
const CARRIERS: Record<string, Look> = {
  machine_gun: soldier("gunner", 1.6),
  mortar: soldier("mortar", 1.6),
};
/** Everyone else, by kind of unit. */
const LOOKS: Record<string, Look> = {
  engineer_squad: soldier("engineer", 1.5),
  rifle_squad: RIFLEMAN,
  machine_gun_squad: RIFLEMAN,
  mortar_squad: RIFLEMAN,
  carver_pack: {
    model: "creature",
    body: "beast",
    footing: 0.5,
    // Nobody paints these.
    paintFrom: 9,
    paintWidth: 0,
    brightness: 1.5,
  },
  light_vehicle: {
    model: "light_vehicle",
    body: "vehicle",
    footing: 1.4,
    paintFrom: 1.2,
    paintWidth: 0.42,
    brightness: 0.62,
  },
  heavy_vehicle: {
    model: "heavy_vehicle",
    body: "vehicle",
    footing: 2,
    paintFrom: 1.4,
    paintWidth: 0.55,
    brightness: 1.6,
  },
};
const UNKNOWN: Look = {
  model: "",
  body: "soldier",
  footing: 0,
  paintFrom: 1,
  paintWidth: 1,
  brightness: 1,
};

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
/** Vehicles are heavy. Without this they seem to hover, as the sun is low. */
const SETTLED_M = 0.09;
/** Shadows reach into view from things this far outside it. */
const SHADOW_REACH_M = 8;

/** How fast someone gets down or up again, in times per second. */
const STANCE_RATE = 4.5;
/** Ground this far below its old height gives enough shelter to kneel in. */
const DUG_IN_M = 0.6;

/** Those who lie down follow the slope, measured this far out. */
const LYING_FOOTING = 0.8;

/** Metres that a pair of steps takes, and how high and how far it rocks. */
const GAITS = {
  soldier: { stride: 1.5, rise: 0.05, pitch: 0, roll: 0.035 },
  beast: { stride: 2.6, rise: 0.3, pitch: 0.2, roll: 0.05 },
} as const;
/** Slower than this, in metres per second, nobody seems to take steps. */
const STEPPING_SPEED = 0.6;
const LUNGE_SECONDS = 0.32;

const FALLING_SECONDS = 0.45;
const LYING_SECONDS = 26;
const SINKING_SECONDS = 4;
/** More bodies than this and the oldest go early. */
const MOST_FALLEN = 260;
const BURNT = new THREE.Color(0x14110e);

interface Walker {
  x: number;
  y: number;
  z: number;
  /** From 0, upright, to 1, down. */
  low: number;
  /** Metres gone, and how much that shows, from 0 to 1. */
  gone: number;
  stepping: number;
  /** Seconds left of a blow it is striking. */
  lunge: number;
  seen: number;
}

interface Fallen {
  look: Look;
  owner: number;
  x: number;
  z: number;
  heading: number;
  /** Which way the body falls, and how far round it ends up. */
  tilt: number;
  roll: number;
  age: number;
}

export class UnitView {
  readonly object = new THREE.Group();
  /** Resolves when every model has loaded. */
  readonly ready: Promise<unknown>;

  readonly #kinds: () => readonly UnitKind[];
  readonly #weapons: () => readonly WeaponKind[];
  readonly #meshes = new Map<string, THREE.InstancedMesh>();
  readonly #walkers = new Map<number, Walker>();
  readonly #colours = TEAM_COLOURS.map((hex) => new THREE.Color(hex));
  readonly #frustum = new THREE.Frustum();
  readonly #sphere = new THREE.Sphere();
  readonly #matrix = new THREE.Matrix4();
  readonly #fallen: Fallen[] = [];
  #frame = 0;
  #seconds = 0;

  constructor(kinds: () => readonly UnitKind[], weapons: () => readonly WeaponKind[]) {
    this.#kinds = kinds;
    this.#weapons = weapons;
    const marker = new THREE.CapsuleGeometry(0.45, 0.9, 3, 8).translate(0, 0.9, 0);
    this.#add("", marker, new THREE.MeshStandardMaterial());
    const loader = new GLTFLoader();
    this.ready = Promise.all(
      [...new Set([...Object.values(LOOKS), ...Object.values(CARRIERS)])].map(async (look) => {
        const { model } = look;
        const file = await loader.loadAsync(FILES[`../models/${model}.glb`] ?? model);
        const mesh = file.scene.getObjectByProperty("isMesh", true) as THREE.Mesh;
        const { map } = mesh.material as THREE.MeshStandardMaterial;
        this.#add(model, mesh.geometry, unitMaterial(map, look));
      }),
    );
  }

  /**
   * Those who died fall down where they stood, unless `atPort` says that this
   * was inside a structure.
   */
  show(events: readonly BattleEvent[], atPort: (x: number, z: number) => boolean): void {
    for (const event of events) {
      if (event.type === "shot" && this.#weapons()[event.weapon]?.melee) {
        const walker = this.#walkers.get(event.entity);
        if (walker) walker.lunge = LUNGE_SECONDS;
      }
      if (event.type !== "death" || atPort(event.x, event.z)) continue;
      const { x, z, heading, owner, entity } = event;
      const side = entity % 3;
      this.#fallen.push({
        look: this.#lookOf(event.kind, event.weapon),
        owner,
        x,
        z,
        heading: heading + (((entity * 37) % 100) / 100 - 0.5),
        tilt: side === 0 ? -1.5 : 1.5,
        roll: side === 2 ? 0.7 : -0.4,
        age: 0,
      });
      if (this.#fallen.length > MOST_FALLEN) {
        // Wrecks stay for as long as the simulation has them.
        const oldest = this.#fallen.findIndex(({ look }) => look.body !== "vehicle");
        this.#fallen.splice(Math.max(0, oldest), 1);
      }
    }
  }

  /** Forgets the dead, for a new battle. */
  clear(): void {
    this.#fallen.length = 0;
    this.#walkers.clear();
  }

  #lookOf(kind: number, weapon: number): Look {
    const carrier = CARRIERS[this.#weapons()[weapon]?.name ?? ""];
    return carrier ?? LOOKS[this.#kinds()[kind]?.name ?? ""] ?? UNKNOWN;
  }

  update(frame: Frame, seconds: number, ground: TerrainField, lens: THREE.Camera): void {
    this.#frame++;
    this.#seconds += seconds;
    this.#matrix.multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse);
    this.#frustum.setFromProjectionMatrix(this.#matrix);
    for (const mesh of this.#meshes.values()) mesh.count = 0;

    for (let i = 0; i < frame.count; i++) {
      const packed = frame.packed[i] ?? 0;
      if (isInside(packed)) continue;
      const [x, z, owner] = [frame.x[i] ?? 0, frame.z[i] ?? 0, ownerIn(packed)];
      const heading = frame.heading[i] ?? 0;
      const look = this.#lookOf(kindIn(packed), weaponIn(frame.state[i] ?? 0));
      const height = ground.heightAt(x, z);
      const walker = this.#ease(frame.ids[i] ?? 0, x, height, z, seconds);
      const down =
        look.body !== "soldier" ? 0 : isPinned(packed) ? 1 : isSuppressed(packed) ? 0.45 : 0;
      const step = STANCE_RATE * seconds;
      walker.low += Math.max(-step, Math.min(step, down - walker.low));
      if (!this.#inView(x, walker.y, z)) continue;
      const dugIn = ground.dugAt(x, z) > DUG_IN_M;
      const footing = walker.low > 0 && !dugIn ? LYING_FOOTING : look.footing;
      const above = walker.y - height - (look.body === "vehicle" ? SETTLED_M : 0);
      place(this.#matrix, ground, footing, heading, x, above, z);
      if (look.body !== "vehicle") stride(this.#matrix, walker, GAITS[look.body]);
      if (isWorking(packed)) swing(this.#matrix, this.#seconds, frame.ids[i] ?? 0);
      if (walker.low > 0) crouch(this.#matrix, walker.low, dugIn);
      this.#draw(look, this.#colours[owner % this.#colours.length]);
    }
    this.#drawFallen(ground, seconds);
    for (const mesh of this.#meshes.values()) uploadInstances(mesh);
    for (const [id, walker] of this.#walkers) {
      if (walker.seen !== this.#frame) this.#walkers.delete(id);
    }
  }

  #inView(x: number, y: number, z: number): boolean {
    this.#sphere.center.set(x, y, z);
    this.#sphere.radius = SHADOW_REACH_M;
    return this.#frustum.intersectsSphere(this.#sphere);
  }

  /** Adds a copy of a model where `#matrix` says. */
  #draw(look: Look, colour: THREE.Color | undefined): void {
    const mesh = this.#meshes.get(look.model) ?? this.#meshes.get("");
    if (!mesh || mesh.count === MAX_PER_MODEL) return;
    mesh.setMatrixAt(mesh.count, this.#matrix);
    if (colour) mesh.setColorAt(mesh.count, colour);
    mesh.count++;
  }

  #drawFallen(ground: TerrainField, seconds: number): void {
    for (const body of this.#fallen) {
      body.age += seconds;
      const { look, x, z, heading, age } = body;
      const vehicle = look.body === "vehicle";
      if (vehicle && ground.isWreck(x, z)) body.age = Math.min(age, LYING_SECONDS);
      const sunk = Math.max(0, age - LYING_SECONDS) / SINKING_SECONDS;
      if (!this.#inView(x, ground.heightAt(x, z), z)) continue;
      // In a trench there is no room to stretch out. They slump down instead.
      const dugIn = ground.dugAt(x, z) > DUG_IN_M;
      const footing = vehicle ? look.footing : dugIn ? 0 : LYING_FOOTING;
      const above = vehicle ? -SETTLED_M - 2.6 * sunk : -0.6 * sunk;
      place(this.#matrix, ground, footing, heading, x, above, z);
      if (!vehicle) {
        const fall = Math.min(1, age / FALLING_SECONDS) ** 2;
        if (look.body === "beast") {
          // Over on its side, legs in the air.
          bend.makeRotationZ(1.35 * body.tilt * fall).setPosition(0, 0.62 * fall, 0);
        } else {
          const [tilt, rise] = dugIn ? [0.62 * body.tilt, -0.5] : [body.tilt, 0.2];
          bend.makeRotationX(tilt * fall).setPosition(0, rise * fall, 0);
        }
        turn.makeRotationY(body.roll * fall);
        this.#matrix.multiply(turn).multiply(bend);
      }
      this.#draw(look, vehicle ? BURNT : this.#colours[body.owner % this.#colours.length]);
    }
    const gone = this.#fallen.findIndex(({ age }) => age > LYING_SECONDS + SINKING_SECONDS);
    if (gone >= 0) this.#fallen.splice(gone, 1);
  }

  /** Brings someone to a new place without a jump in height. */
  #ease(id: number, x: number, ground: number, z: number, seconds: number): Walker {
    let walker = this.#walkers.get(id);
    if (!walker) {
      // Started at different points of a step, so that they do not march in time.
      walker = { x, y: ground, z, low: 0, gone: id * 0.77, stepping: 0, lunge: 0, seen: 0 };
      this.#walkers.set(id, walker);
    }
    const moved = Math.hypot(x - walker.x, z - walker.z);
    const most = moved * 1.2 + CLIMB_RATE * seconds;
    walker.y += Math.max(-most, Math.min(most, ground - walker.y));
    walker.gone += moved;
    const steps = seconds > 0 && moved / seconds > STEPPING_SPEED ? 1 : 0;
    walker.stepping += (steps - walker.stepping) * Math.min(1, seconds * 8);
    walker.lunge = Math.max(0, walker.lunge - seconds);
    [walker.x, walker.z, walker.seen] = [x, z, this.#frame];
    return walker;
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
  let y = ground.belowWreck(x, z);
  if (footing > 0) {
    const at = (dx: number, dz: number) => ground.belowWreck(x + dx * footing, z + dz * footing);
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

/** Rocks someone on their way, and throws them forward when they strike. */
function stride(
  matrix: THREE.Matrix4,
  { gone, stepping, lunge }: Walker,
  gait: { stride: number; rise: number; pitch: number; roll: number },
): void {
  if (stepping < 0.02 && lunge === 0) return;
  const phase = (gone / gait.stride) * 2 * Math.PI;
  const strike = Math.sin((lunge / LUNGE_SECONDS) * Math.PI);
  const [rise, pitch] = [
    stepping * gait.rise * Math.abs(Math.sin(phase)) + 0.35 * strike,
    stepping * gait.pitch * Math.cos(phase * 2) + 0.4 * strike,
  ];
  bend.makeRotationX(pitch).setPosition(0, rise, -0.7 * strike);
  turn.makeRotationZ(stepping * gait.roll * Math.sin(phase));
  matrix.multiply(bend).multiply(turn);
}

/** Bends a digger forward and back. The models have no joints to move. */
function swing(matrix: THREE.Matrix4, seconds: number, id: number): void {
  const stroke = Math.sin(seconds * 5 + id * 1.7);
  bend.makeRotationX(-0.2 - 0.24 * stroke).setPosition(0, -0.06 * stroke, 0);
  matrix.multiply(bend);
}

/** Gets someone down: flat on the ground, or only on their knees when dug in. */
function crouch(matrix: THREE.Matrix4, low: number, dugIn: boolean): void {
  if (dugIn) bend.makeRotationX(-0.3 * low).setPosition(0, -0.45 * low, 0.15 * low);
  else bend.makeRotationX(-1.38 * low).setPosition(0, 0.22 * low, 0.9 * low);
  matrix.multiply(bend);
}

const bend = new THREE.Matrix4();
const turn = new THREE.Matrix4();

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
