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
import { place, underfoot, WALL_M } from "./place.ts";
import { Figures } from "./soldier/figures.ts";
import { FALL_SECONDS, fall, stand, WAYS, type Way } from "./soldier/moves.ts";
import { bend, type Pose } from "./soldier/pose.ts";
import { Soldier } from "./soldier/soldier.ts";
import { type Paint, unitMaterial } from "./unit-material.ts";

const MAX_PER_MODEL = 1024;
export const TEAM_COLOURS = [0x3f8ba6, 0xb8402a] as const;

interface Look extends Paint {
  /** File name in `src/models`. */
  model: string;
  body: "soldier" | "vehicle" | "beast";
  /** Half the distance between the points it rests on. 0 stays upright. */
  footing: number;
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
  body: "vehicle",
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

/** Ground this far below its old height leaves no room to lie down. */
const DUG_IN_M = 0.6;

/** Those who lie down follow the slope, measured this far out. */
const LYING_FOOTING = 0.8;

/** Metres that a beast's leap takes, and how high and how far it rocks. */
const GAIT = { stride: 2.6, rise: 0.3, pitch: 0.2, roll: 0.05 };
/** Slower than this, in metres per second, it does not leap. */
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
  /** Only soldiers have joints to move. */
  soldier: Soldier | undefined;
  /** Who it looks like, and which copy of that is in the picture. */
  figures: Figures | undefined;
  copy: number | undefined;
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
  /** How far round it turns as it falls. */
  turn: number;
  /** Which way a beast rolls over. */
  tilt: number;
  roll: number;
  age: number;
  /** What a soldier was doing, and how it falls from there. */
  start: Pose | undefined;
  way: Way;
  /** Whether it has been in the picture. */
  shown: boolean;
  /** How it lies once it no longer moves. */
  rest: { pose: Pose; bones: Float32Array } | undefined;
}

export class UnitView {
  readonly object = new THREE.Group();
  /** Resolves when every model has loaded. */
  readonly ready: Promise<unknown>;

  readonly #kinds: () => readonly UnitKind[];
  readonly #weapons: () => readonly WeaponKind[];
  readonly #meshes = new Map<string, THREE.InstancedMesh>();
  readonly #figures = new Map<string, Figures>();
  readonly #walkers = new Map<number, Walker>();
  readonly #colours = TEAM_COLOURS.map((hex) => new THREE.Color(hex));
  readonly #frustum = new THREE.Frustum();
  readonly #sphere = new THREE.Sphere();
  readonly #matrix = new THREE.Matrix4();
  readonly #fallen: Fallen[] = [];
  #frame = 0;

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
        if (look.body !== "soldier") {
          this.#add(model, mesh.geometry, unitMaterial(map, look));
          return;
        }
        const figures = new Figures(model, mesh.geometry, map, look, MAX_PER_MODEL);
        this.#figures.set(model, figures);
        this.object.add(figures.mesh);
      }),
    );
  }

  /**
   * Those who died fall down where they stood, unless `atPort` says that this
   * was inside a structure.
   */
  show(events: readonly BattleEvent[], atPort: (x: number, z: number) => boolean): void {
    for (const event of events) {
      const walker = this.#walkers.get(event.entity);
      if (event.type === "shot" || event.type === "launch") {
        walker?.soldier?.fire(Math.atan2(event.toX - event.x, event.z - event.toZ));
        if (walker && this.#weapons()[event.weapon]?.melee) walker.lunge = LUNGE_SECONDS;
      }
      if (event.type !== "death" || atPort(event.x, event.z)) continue;
      const { x, z, heading, owner, entity } = event;
      const side = entity % 3;
      this.#fallen.push({
        look: this.#lookOf(event.kind, event.weapon),
        owner,
        x,
        z,
        heading,
        turn: ((entity * 37) % 100) / 100 - 0.5,
        tilt: side === 0 ? -1.5 : 1.5,
        roll: side === 2 ? 0.7 : -0.4,
        age: 0,
        start: walker?.soldier?.pose(),
        way: WAYS[side] ?? "back",
        shown: false,
        rest: undefined,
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
    this.#matrix.multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse);
    this.#frustum.setFromProjectionMatrix(this.#matrix);
    for (const mesh of this.#meshes.values()) mesh.count = 0;
    for (const { mesh } of this.#figures.values()) mesh.count = 0;

    for (let i = 0; i < frame.count; i++) {
      const packed = frame.packed[i] ?? 0;
      if (isInside(packed)) continue;
      const [x, z, owner] = [frame.x[i] ?? 0, frame.z[i] ?? 0, ownerIn(packed)];
      const [id, heading] = [frame.ids[i] ?? 0, frame.heading[i] ?? 0];
      const look = this.#lookOf(kindIn(packed), weaponIn(frame.state[i] ?? 0));
      const height = ground.heightAt(x, z);
      const known = this.#walkers.get(id);
      const [dx, dz] = known ? [x - known.x, z - known.z] : [0, 0];
      const walker = this.#ease(id, x, height, z, seconds);
      const { soldier, figures } = this.#cast(id, walker, look);
      const dugIn = soldier !== undefined && ground.dugAt(x, z) > DUG_IN_M;
      if (soldier) {
        const forwards = dx * Math.sin(heading) >= dz * Math.cos(heading);
        const around = {
          heading,
          suppressed: isSuppressed(packed),
          pinned: isPinned(packed),
          working: isWorking(packed),
          dugIn,
        };
        soldier.advance(Math.hypot(dx, dz) * (forwards ? 1 : -1), around, seconds);
      }
      if (!this.#inView(x, walker.y, z)) continue;
      const colour = this.#colours[owner % this.#colours.length] ?? BURNT;
      const above = walker.y - height;
      if (soldier && figures) {
        const pose = soldier.pose();
        walker.copy = this.#pose(figures, ground, pose, heading, x, above, z, colour);
        continue;
      }
      const settled = look.body === "vehicle" ? SETTLED_M : 0;
      place(this.#matrix, ground, look, heading, x, above - settled, z);
      if (look.body === "beast") stride(this.#matrix, walker);
      this.#draw(look, colour);
    }
    this.#drawFallen(ground, seconds);
    for (const mesh of this.#meshes.values()) uploadInstances(mesh);
    for (const figures of this.#figures.values()) figures.upload();
    for (const [id, walker] of this.#walkers) {
      if (walker.seen !== this.#frame) this.#walkers.delete(id);
    }
  }

  /** What a soldier is seen doing, for tests. */
  doing(entity: number): string | undefined {
    return this.#walkers.get(entity)?.soldier?.doing;
  }

  /** Where the muzzle of someone's gun is, if it is in the picture. */
  muzzle(entity: number): THREE.Vector3 | undefined {
    const { figures, copy } = this.#walkers.get(entity) ?? {};
    return copy === undefined ? undefined : figures?.muzzle(copy);
  }

  /** Finds out who plays a soldier. That changes when it picks up another weapon. */
  #cast(id: number, walker: Walker, look: Look): Walker {
    const figures = this.#figures.get(look.model);
    if (figures !== walker.figures) {
      walker.figures = figures;
      walker.soldier = figures && new Soldier(id, figures.rig, figures.manner);
    }
    return walker;
  }

  /** Adds a soldier. `above` is how high it is over the ground. */
  #pose(
    figures: Figures,
    ground: TerrainField,
    pose: Pose,
    heading: number,
    x: number,
    above: number,
    z: number,
    colour: THREE.Color,
    ready?: Float32Array,
  ): number | undefined {
    // Whoever lies down lies along the slope, so to them the ground is level.
    const lying = Math.min(1, Math.max(0, Math.abs(pose.pitch) - 0.4) / 0.9);
    const stance = { footing: lying > 0 ? LYING_FOOTING : 0, share: lying, wall: WALL_M };
    place(this.#matrix, ground, stance, heading, x, above, z);
    return figures.add(this.#matrix, colour, (out, offset) => {
      if (ready) out.set(ready, offset);
      else bend(out, offset, figures.rig, pose, underfoot(ground, heading, x, z, 1 - lying));
    });
  }

  #inView(x: number, y: number, z: number): boolean {
    this.#sphere.center.set(x, y, z);
    this.#sphere.radius = SHADOW_REACH_M;
    return this.#frustum.intersectsSphere(this.#sphere);
  }

  /** Adds a copy of a model where `#matrix` says. */
  #draw(look: Look, colour: THREE.Color): void {
    const mesh = this.#meshes.get(look.model) ?? this.#meshes.get("");
    if (!mesh || mesh.count === MAX_PER_MODEL) return;
    mesh.setMatrixAt(mesh.count, this.#matrix);
    mesh.setColorAt(mesh.count, colour);
    mesh.count++;
  }

  #drawFallen(ground: TerrainField, seconds: number): void {
    for (const body of this.#fallen) {
      body.age += seconds;
      const { look, x, z, age } = body;
      const vehicle = look.body === "vehicle";
      if (vehicle && ground.isWreck(x, z)) body.age = Math.min(age, LYING_SECONDS);
      const sunk = Math.max(0, age - LYING_SECONDS) / SINKING_SECONDS;
      if (!this.#inView(x, ground.heightAt(x, z), z)) continue;
      const colour = this.#colours[body.owner % this.#colours.length] ?? BURNT;
      const figures = this.#figures.get(look.model);
      if (figures) {
        this.#drawFallenSoldier(figures, ground, body, -0.6 * sunk, colour);
        continue;
      }
      const fallen = Math.min(1, age / FALLING_SECONDS) ** 2;
      const heading = body.heading + (vehicle ? 0 : body.turn * fallen);
      const footing = vehicle ? look.footing : LYING_FOOTING;
      const above = vehicle ? -SETTLED_M - 2.6 * sunk : -0.6 * sunk;
      place(this.#matrix, ground, { footing }, heading, x, above, z);
      if (!vehicle) {
        // Over on its side, legs in the air.
        tilted.makeRotationZ(1.35 * body.tilt * fallen).setPosition(0, 0.62 * fallen, 0);
        turned.makeRotationY(body.roll * fallen);
        this.#matrix.multiply(turned).multiply(tilted);
      }
      this.#draw(look, vehicle ? BURNT : colour);
    }
    const gone = this.#fallen.findIndex(({ age }) => age > LYING_SECONDS + SINKING_SECONDS);
    if (gone >= 0) this.#fallen.splice(gone, 1);
  }

  #drawFallenSoldier(
    figures: Figures,
    ground: TerrainField,
    body: Fallen,
    above: number,
    colour: THREE.Color,
  ): void {
    const { x, z, age, rest } = body;
    const { rig, manner } = figures;
    // In a trench there is no room to stretch out. They slump down instead.
    if (!body.shown && ground.dugAt(x, z) > DUG_IN_M) body.way = "slump";
    body.shown = true;
    const pose = rest?.pose ?? fall(rig, manner, body.start ?? stand(rig, 0), body.way, age);
    const heading = body.heading + body.turn * Math.min(1, age / FALLING_SECONDS) ** 2;
    const copy = this.#pose(figures, ground, pose, heading, x, above, z, colour, rest?.bones);
    if (!rest && age > FALL_SECONDS && copy !== undefined) {
      body.rest = { pose, bones: figures.bonesOf(copy) };
    }
  }

  /** Brings someone to a new place without a jump in height. */
  #ease(id: number, x: number, ground: number, z: number, seconds: number): Walker {
    let walker = this.#walkers.get(id);
    if (!walker) {
      // Started at different points of a step, so that they do not march in time.
      walker = {
        x,
        y: ground,
        z,
        soldier: undefined,
        figures: undefined,
        copy: undefined,
        gone: id * 0.77,
        stepping: 0,
        lunge: 0,
        seen: 0,
      };
      this.#walkers.set(id, walker);
    }
    const moved = Math.hypot(x - walker.x, z - walker.z);
    const most = moved * 1.2 + CLIMB_RATE * seconds;
    walker.y += Math.max(-most, Math.min(most, ground - walker.y));
    walker.gone += moved;
    const steps = seconds > 0 && moved / seconds > STEPPING_SPEED ? 1 : 0;
    walker.stepping += (steps - walker.stepping) * Math.min(1, seconds * 8);
    walker.lunge = Math.max(0, walker.lunge - seconds);
    walker.copy = undefined;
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

/** Lets a beast leap along, and throws it forward when it strikes. */
function stride(matrix: THREE.Matrix4, { gone, stepping, lunge }: Walker): void {
  if (stepping < 0.02 && lunge === 0) return;
  const phase = (gone / GAIT.stride) * 2 * Math.PI;
  const strike = Math.sin((lunge / LUNGE_SECONDS) * Math.PI);
  const [rise, pitch] = [
    stepping * GAIT.rise * Math.abs(Math.sin(phase)) + 0.35 * strike,
    stepping * GAIT.pitch * Math.cos(phase * 2) + 0.4 * strike,
  ];
  tilted.makeRotationX(pitch).setPosition(0, rise, -0.7 * strike);
  turned.makeRotationZ(stepping * GAIT.roll * Math.sin(phase));
  matrix.multiply(tilted).multiply(turned);
}

const [tilted, turned] = [new THREE.Matrix4(), new THREE.Matrix4()];
