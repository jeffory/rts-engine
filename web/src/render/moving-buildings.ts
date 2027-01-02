/**
 * Draws buildings with parts that move: all of one kind at once, however far
 * each of them has been built or has fallen apart.
 */

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Structure } from "../sim/structures.ts";
import type { TerrainField } from "../terrain/field.ts";
import { type AssembledKind, AssembledModel } from "./assembled-model.ts";
import { type BroodKind, BroodModel } from "./brood-model.ts";
import { type Goal, Life } from "./building-life.ts";
import { BROKEN, IDLE, type Task, Work } from "./building-work.ts";
import type { Clearing } from "./clearings.ts";
import { prepareInstances, uploadInstances } from "./instances.ts";
import { step } from "./joints.ts";
import { movingMaterial, movingShadow } from "./moving-material.ts";
import type { Lie, MovingModel, Shapes, Spot } from "./moving-model.ts";
import { BREAKS_OPEN } from "./openings.ts";
import type { SeenGround } from "./seen-ground.ts";
import { shaded } from "./shaded.ts";
import { Skeletons } from "./unit-material.ts";
import { TEAM_COLOURS } from "./unit-view.ts";

const FILES = import.meta.glob<string>("../models/{brood,guild,hoist,landing_pad,roost}.glb", {
  query: "?url",
  import: "default",
  eager: true,
});

export type MovingKind = BroodKind | AssembledKind;
export const isMoving = (name: string): name is MovingKind => name in KINDS;

interface Look {
  /** The name of its file, and any mesh in there. All of them share one picture. */
  file: string;
  mesh: string;
  make: (shapeOf: Shapes) => MovingModel;
  most: number;
  /** As far from its middle, there is nothing of it, and nothing of its shadow. */
  reach_m: number;
  /** How light the backs of its first part are, and those of all others. */
  backs: readonly [number, number];
  /** Many of them side by side should not all look the same. */
  turned?: boolean;
  /** A hole in the ground. Nobody hatches there, and nothing grows in it. */
  hole?: boolean;
}

/** The teeth of a bed are so thin that one sees their backs. */
const BROOD = { file: "brood", mesh: "rib", backs: [0.45, 0] } as const;
const GUILD = { file: "guild", mesh: "house", backs: [0.32, 0.32] } as const;
const KINDS: Readonly<Record<MovingKind, Look>> = {
  hive: { ...BROOD, make: (shapeOf) => new BroodModel("hive", shapeOf), most: 24, reach_m: 30 },
  nest: {
    ...BROOD,
    make: (shapeOf) => new BroodModel("nest", shapeOf),
    ...{ most: 128, reach_m: 14, turned: true },
  },
  larder: {
    ...BROOD,
    make: (shapeOf) => new BroodModel("larder", shapeOf),
    ...{ most: 48, reach_m: 14, turned: true },
  },
  tunnel_mouth: {
    ...BROOD,
    make: (shapeOf) => new BroodModel("tunnel_mouth", shapeOf),
    ...{ most: 64, reach_m: 14, hole: true },
  },
  headquarters: {
    ...GUILD,
    make: (shapeOf) => new AssembledModel("headquarters", shapeOf),
    ...{ most: 24, reach_m: 24 },
  },
  shift_house: {
    ...GUILD,
    make: (shapeOf) => new AssembledModel("shift_house", shapeOf),
    ...{ most: 48, reach_m: 14 },
  },
  conversion_yard: {
    ...GUILD,
    make: (shapeOf) => new AssembledModel("conversion_yard", shapeOf),
    ...{ most: 48, reach_m: 18 },
  },
  crusher: {
    ...GUILD,
    make: (shapeOf) => new AssembledModel("crusher", shapeOf),
    ...{ most: 48, reach_m: 16 },
  },
  rivet_tower: {
    ...GUILD,
    make: (shapeOf) => new AssembledModel("rivet_tower", shapeOf),
    ...{ most: 64, reach_m: 10 },
  },
  hoist: {
    ...{ file: "hoist", mesh: "base", backs: [0.32, 0.32] },
    make: (shapeOf) => new AssembledModel("hoist", shapeOf),
    ...{ most: 48, reach_m: 16 },
  },
  landing_pad: {
    ...{ file: "landing_pad", mesh: "deck", backs: [0.32, 0.32] },
    make: (shapeOf) => new AssembledModel("landing_pad", shapeOf),
    ...{ most: 48, reach_m: 20 },
  },
  roost: {
    ...{ file: "roost", mesh: "trunk", backs: [0.5, 0.35] },
    make: (shapeOf) => new AssembledModel("roost", shapeOf),
    ...{ most: 64, reach_m: 14, turned: true },
  },
};
/** From then on nothing lies over a pit any more that is opened from below. */
const OPEN_FROM = 0.46;
/** How long it takes until earth lies over one that was open. */
const COVERS_SECONDS = 0.7;
const MOST_WRECKS = 24;
/** A finished one is gone before one hears that it has fallen, or the other way round. */
const WAITS_SECONDS = 0.6;
/** One that is not finished yet is taken away again. */
const WITHERS_SECONDS = 1.6;

/** No two of a few in a row are turned the same way. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** Those who are new stand at most so far from its edge. */
const BESIDE_M = 7;

interface Building extends Spot {
  id: number;
  kind: MovingKind;
  owner: number;
  life: Life;
  work: Work;
  goal: Goal;
  place: THREE.Matrix4;
  lie: Lie;
  earth: THREE.Mesh | undefined;
  /** How far it had grown when the earth around it was laid. */
  laid: number;
  finished: boolean;
  /** Seconds since it is no longer there. */
  gone?: number;
}

/** What tests can ask. */
export interface ShownBuilding extends Pick<Work, "lift" | "worked" | "turned" | "facing"> {
  kind: MovingKind;
  grown: number;
  fallen: number;
  ruined: number;
}

interface Kind {
  model: MovingModel;
  mesh: THREE.InstancedMesh;
  skeletons: Skeletons;
  /** For the preview of where it would be. */
  shape: THREE.BufferGeometry;
}

/** Below this health, in percent, nothing runs any more. */
const RUNS_FROM = 35;

export class MovingBuildings {
  /** What goes on in the player's own. */
  tasks: ReadonlyMap<number, Task> = new Map();
  /** Those that are opened from below. The ground swells there before it breaks open. */
  below: ReadonlySet<number> = new Set();
  /** Hears when something big hits the ground. */
  onLanding: ((x: number, z: number, wide: number) => void) | undefined;

  readonly object = new THREE.Group();
  readonly ready: Promise<unknown>;
  readonly #ground: TerrainField;
  readonly #soil: THREE.Material;
  readonly #kinds = new Map<MovingKind, Kind>();
  readonly #standing = new Map<number, Building>();
  /** Gone from the list, but not from the picture. */
  readonly #leaving: Building[] = [];
  readonly #wrecks: Building[] = [];
  /** What stood already when the models had not been loaded. */
  #waiting: (() => void) | undefined;
  readonly #frustum = new THREE.Frustum();
  readonly #sphere = new THREE.Sphere();
  readonly #matrix = new THREE.Matrix4();
  readonly #colours = TEAM_COLOURS.map((hex) => new THREE.Color(hex));

  /** The material is that of the ground. */
  constructor(ground: TerrainField, soil: THREE.Material, seen: SeenGround) {
    [this.#ground, this.#soil] = [ground, soil];
    this.ready = this.#load(seen);
  }

  async #load(seen: SeenGround): Promise<void> {
    const loader = new GLTFLoader();
    const files = new Map(
      await Promise.all(
        Object.entries(FILES).map(async ([path, url]) => {
          const name = path.replace(/^.*\/|\.glb$/g, "");
          return [name, (await loader.loadAsync(url)).scene] as const;
        }),
      ),
    );
    for (const [name, look] of Object.entries(KINDS)) {
      const kind = name as MovingKind;
      const scene = files.get(look.file);
      const meshOf = (name: string) => scene?.getObjectByName(name) as THREE.Mesh | undefined;
      const paint = meshOf(look.mesh)?.material as THREE.MeshStandardMaterial | undefined;
      if (paint?.map) paint.map.anisotropy = 8;
      const model = look.make((name) => meshOf(name)?.geometry);
      const skeletons = new Skeletons(look.most, model.places);
      const material = movingMaterial(paint?.map ?? null, skeletons, model.bones, look.backs);
      seen.cover(material);
      const mesh = new THREE.InstancedMesh(model.geometry, material, look.most);
      mesh.customDepthMaterial = movingShadow(skeletons);
      prepareInstances(mesh);
      mesh.castShadow = mesh.receiveShadow = true;
      this.object.add(mesh);
      const shape = new THREE.BufferGeometry();
      shape.setAttribute("position", model.geometry.getAttribute("position"));
      shape.setAttribute("normal", model.geometry.getAttribute("normal"));
      shape.setIndex(model.geometry.getIndex());
      shaded(shape, (up) => 0.62 + 0.38 * up);
      this.#kinds.set(kind, { model, mesh, skeletons, shape });
    }
    this.#waiting?.();
  }

  /** Its shape when it is finished, around the middle of its floor. */
  shapeOf(kind: MovingKind): THREE.BufferGeometry | undefined {
    return this.#kinds.get(kind)?.shape;
  }

  /** How high its floor would be there. On a slope that is more than the simulation says. */
  heightOf(kind: MovingKind, spot: Spot): number | undefined {
    return this.#kinds.get(kind)?.model.lieOn(this.#under, spot).high;
  }

  /** Call when anything about them has changed. */
  show(structures: readonly (Structure & { name: MovingKind })[]): void {
    this.#waiting = undefined;
    if (this.#kinds.size === 0) {
      this.#waiting = () => this.show(structures);
      return;
    }
    const there = new Set(structures.map(({ id }) => id));
    for (const [id, building] of this.#standing) {
      if (there.has(id)) continue;
      this.#standing.delete(id);
      this.#leaving.push(Object.assign(building, { gone: 0 }));
    }
    for (const structure of structures) {
      const { id, health, finished } = structure;
      const goal = { grown: finished ? 1 : health / 100, health: 100, ruined: false };
      if (finished) goal.health = health;
      const known = this.#standing.get(id);
      const building = known ?? this.#raise(structure.name, structure);
      [building.goal, building.finished] = [goal, finished];
      if (known) continue;
      this.#standing.set(id, building);
      building.life.settle(goal);
    }
  }

  /** The gun of one shoots that way, in radians clockwise from north. */
  aim(id: number, bearing: number): void {
    const building = this.#standing.get(id);
    building?.work.aim(bearing - building.heading);
  }

  /** It has been destroyed. What is left of it stays there. */
  collapse(kind: MovingKind, spot: Spot): void {
    const here = (one: Building) => Math.hypot(one.x - spot.x, one.z - spot.z) < 1;
    const at = this.#leaving.findIndex(here);
    let [wreck] = at < 0 ? [] : this.#leaving.splice(at, 1);
    if (!wreck) {
      const [id, standing] = [...this.#standing].find(([, one]) => here(one)) ?? [];
      if (id !== undefined) this.#standing.delete(id);
      wreck = standing;
    }
    if (this.#kinds.size === 0) return;
    if (!wreck) {
      wreck = this.#raise(kind, { ...spot, id: 0, owner: 0 });
      wreck.life.settle(wreck.goal);
    }
    wreck.goal = { grown: 1, health: 0, ruined: true };
    this.#wrecks.push(wreck);
    if (this.#wrecks.length > MOST_WRECKS) this.#drop(this.#wrecks.shift());
  }

  /** Forgets everything, for a new battle. */
  clear(): void {
    for (const building of this.#all()) this.#drop(building);
    this.#standing.clear();
    this.#leaving.length = this.#wrecks.length = 0;
  }

  /** `seconds` are those of the battle. */
  advance(seconds: number, lens: THREE.PerspectiveCamera): void {
    this.#leave(seconds);
    lens.updateMatrixWorld();
    this.#matrix.multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse);
    this.#frustum.setFromProjectionMatrix(this.#matrix);
    for (const { mesh } of this.#kinds.values()) mesh.count = 0;
    for (const building of this.#all()) {
      const { id, kind, life, work, goal, owner, place, finished } = building;
      if (!life.still) {
        const before = life.stage.ruined;
        life.advance(goal, seconds);
        if (life.stage.ruined > before) this.#land(building, before);
      }
      const covers =
        this.below.has(id) && !finished ? step(OPEN_FROM, BREAKS_OPEN, life.stage.grown) : 0;
      const [was, most] = [life.stage.covered ?? 0, seconds / COVERS_SECONDS];
      life.stage.covered = was + Math.max(-most, Math.min(most, covers - was));
      const runs = finished && !goal.ruined && goal.health >= RUNS_FROM;
      work.advance(runs ? (this.tasks.get(id) ?? IDLE) : BROKEN, seconds);
      this.#lay(building);
      const drawn = this.#kinds.get(kind);
      if (!drawn || !this.#inView(building)) continue;
      const { model, mesh, skeletons } = drawn;
      if (mesh.count === KINDS[kind].most) continue;
      model.pose(skeletons.numbers, life.stage, work, skeletons.at(mesh.count));
      mesh.setMatrixAt(mesh.count, place);
      mesh.setColorAt(mesh.count, this.#colours[owner % this.#colours.length] as THREE.Color);
      mesh.count++;
    }
    for (const { mesh, skeletons } of this.#kinds.values()) {
      uploadInstances(mesh);
      skeletons.upload(mesh.count);
    }
  }

  #land({ kind, life, x, z, heading }: Building, before: number): void {
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    for (const one of this.#kinds.get(kind)?.model.lands ?? []) {
      if (before >= one.ruined || life.stage.ruined < one.ruined) continue;
      this.onLanding?.(x + cos * one.x - sin * one.z, z + sin * one.x + cos * one.z, one.wide);
    }
  }

  /** Someone new is here. Says which kind of building of that player they come out of, if any. */
  arrived(x: number, z: number, player: number): MovingKind | undefined {
    const from = [...this.#standing.values()].find((one) => {
      if (one.owner !== player || !one.finished || KINDS[one.kind].hole) return false;
      const rim = this.#kinds.get(one.kind)?.model.rim ?? 0;
      return Math.hypot(one.x - x, one.z - z) < rim + BESIDE_M;
    });
    from?.work.arrived();
    return from?.kind;
  }

  /** What has been destroyed and has not come to rest yet. */
  get falling(): readonly { kind: MovingKind; x: number; z: number }[] {
    return this.#wrecks.filter(({ life }) => !life.still);
  }

  /** Holes that somebody is still digging. */
  get holes(): Clearing[] {
    return [...this.#standing.values()].flatMap(({ kind, finished, life, x, z }) => {
      if (!KINDS[kind].hole || finished) return [];
      const rim = this.#kinds.get(kind)?.model.rim ?? 0;
      return [{ x, z, radius: rim * Math.min(1, 5 * life.stage.grown) }];
    });
  }

  /** For tests: what is drawn of each, and how it is. */
  get shown(): ShownBuilding[] {
    return this.#all().map(({ kind, life: { stage }, work }) => {
      const { lift, worked, turned, facing } = work;
      const fallen = stage.down.filter((down) => down === 1).length;
      return {
        kind,
        grown: stage.grown,
        fallen,
        ruined: stage.ruined,
        lift,
        worked,
        turned,
        facing,
      };
    });
  }

  #all(): Building[] {
    return [...this.#standing.values(), ...this.#leaving, ...this.#wrecks];
  }

  #leave(seconds: number): void {
    for (const building of [...this.#leaving]) {
      building.gone = (building.gone ?? 0) + seconds;
      if (!building.finished) building.goal = { grown: 0, health: 100, ruined: false };
      if (building.gone < (building.finished ? WAITS_SECONDS : WITHERS_SECONDS)) continue;
      this.#leaving.splice(this.#leaving.indexOf(building), 1);
      this.#drop(building);
    }
  }

  #raise(
    kind: MovingKind,
    { id, owner, x, z, heading }: Spot & { id: number; owner: number },
  ): Building {
    const { model } = this.#kinds.get(kind) as Kind;
    const turn = KINDS[kind].turned ? GOLDEN_ANGLE * id : 0;
    const spot = { x, z, heading: heading + turn };
    const lie = model.lieOn(this.#under, spot);
    // Its walls stay upright on a slope, and its foot follows the ground.
    const place = new THREE.Matrix4()
      .makeRotationY(-spot.heading)
      .multiply(new THREE.Matrix4().makeShear(lie.x, 0, 0, 0, 0, lie.z))
      .setPosition(x, lie.high, z);
    const earth = model.earth && new THREE.Mesh(model.earth.skirt(), this.#soil);
    if (earth) {
      earth.receiveShadow = true;
      this.object.add(earth);
    }
    const [life, work] = [new Life(model.plan, id), new Work()];
    const goal = { grown: 1, health: 100, ruined: false };
    const rest = { life, work, goal, place, lie, earth, laid: -1, finished: false };
    return { ...spot, id, kind, owner, ...rest };
  }

  /** The earth around it moves along while it grows. */
  #lay(building: Building): void {
    const { kind, life, earth, laid, lie } = building;
    const { grown } = life.stage;
    if (!earth || grown === laid || (Math.abs(grown - laid) < 0.004 && grown < 1)) return;
    building.laid = grown;
    const { model } = this.#kinds.get(kind) ?? {};
    model?.earth?.drape(earth.geometry, grown, lie, this.#under, building);
  }

  /** How high the ground is without the buildings on it. Smooth, as it is drawn. */
  readonly #under = (x: number, z: number): number => {
    const { size } = this.#ground;
    if (size === 0) return 0;
    const [u, v] = [x - 0.5, z - 0.5];
    const [cx, cz] = [Math.floor(u), Math.floor(v)];
    const at = (right: number, down: number) => {
      const cell = (one: number) => Math.min(size - 1, Math.max(0, one));
      return this.#ground.bareHeight(cell(cz + down) * size + cell(cx + right)) / 100;
    };
    const north = at(0, 0) + (at(1, 0) - at(0, 0)) * (u - cx);
    const south = at(0, 1) + (at(1, 1) - at(0, 1)) * (u - cx);
    return north + (south - north) * (v - cz);
  };

  #inView({ kind, x, z, lie }: Building): boolean {
    this.#sphere.center.set(x, lie.high, z);
    this.#sphere.radius = KINDS[kind].reach_m;
    return this.#frustum.intersectsSphere(this.#sphere);
  }

  #drop(building: Building | undefined): void {
    if (!building?.earth) return;
    building.earth.geometry.dispose();
    this.object.remove(building.earth);
  }
}
