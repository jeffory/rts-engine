/** Draws what has been built, is being built, or is about to be. */

import * as THREE from "three";
import type { Selection } from "../input/selection.ts";
import type { StructureKind } from "../sim/module.ts";
import { stays } from "../sim/obstacle.ts";
import type { BattleEvent } from "../sim/snapshot.ts";
import type { Structure } from "../sim/structures.ts";
import type { TerrainField } from "../terrain/field.ts";
import { hash } from "../terrain/noise.ts";
import type { Walls } from "./at-hand.ts";
import { buildingModel, hasBlocks } from "./building-model.ts";
import { dashShape, GroundMarks } from "./ground-marks.ts";
import { isMoving, type MovingBuildings } from "./moving-buildings.ts";
import type { OpenRooms } from "./open-rooms.ts";
import { type Mouth, mouthsAmong } from "./passing.ts";
import type { Site } from "./settler.ts";
import { shaded } from "./shaded.ts";
import { Builder, drawnAt, type StructureModel, structureModel } from "./structure-model.ts";
import type { ThingsView } from "./things.ts";
import { TEAM_COLOURS } from "./unit-view.ts";

/** Damage takes this share of the model away, from the top. */
const BREAKABLE = 0.14;
const MOST_WRECKS = 24;

const SELECTED = 0xf2ead2;
const PLANNED = 0xf0dca0;
const POINTED_AT = 0xffffff;
const FITS = 0xffe9a8;
const BLOCKED = 0xe0452c;
const ATTACKED = 0xe2583a;

export interface Ghost {
  kind: number;
  x: number;
  z: number;
  heading: number;
  floor: number;
  fits: boolean;
}

/** With and without its roof, which stays on if nobody can be inside. */
interface Models {
  whole: StructureModel;
  open?: StructureModel;
}

interface Shown {
  group: THREE.Group;
  solid: THREE.Mesh;
  earth: THREE.Mesh;
  /** The same two without the roof. They are there from the start, but empty. */
  open: THREE.Mesh[];
  /** How much there is of the ones with the roof. */
  drawn: [solid: number, earth: number];
  flags: THREE.Mesh[];
  place: THREE.Matrix4;
}

export class StructureView {
  readonly object = new THREE.Group();
  readonly #ground: TerrainField;
  readonly #kinds: () => readonly StructureKind[];
  readonly #solid: THREE.Material;
  readonly #soil: THREE.Material;
  /** By kind, and by whose it is if that can be seen on it. */
  readonly #models = new Map<string, Models>();
  readonly #things: ThingsView;
  readonly #rooms: OpenRooms;
  /** Draws those of the swarm, which grow instead of being built. */
  readonly #moving: MovingBuildings;
  /** Those without their roof. */
  #open: ReadonlySet<number> = new Set();
  readonly #shown = new Map<number, Shown>();
  readonly #wrecks: THREE.Mesh[] = [];
  readonly #lines: GroundMarks;
  readonly #crosses: GroundMarks;
  readonly #ghostPaint = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    vertexColors: true,
  });
  readonly #block = shaded(new THREE.BoxGeometry(), () => 1);
  /** Always in the scene, so that its shader is ready. */
  readonly #ghost = new THREE.Mesh<THREE.BufferGeometry>(this.#block, this.#ghostPaint);
  /** Drawn first and not seen, so that only the front of the other one shows. */
  readonly #ghostFront = new THREE.Mesh<THREE.BufferGeometry>(
    this.#block,
    new THREE.MeshBasicMaterial({ transparent: true, colorWrite: false, fog: false }),
  );
  #structures: readonly Structure[] = [];
  /** Where people inside stand, and how high the slit in front of them is. */
  #slits: { x: number; z: number; y: number }[] = [];
  /** Of all that stand there. */
  walls: readonly Walls[] = [];
  /** Those that grow by themselves, once somebody has turned into them, and the plans for them. */
  sites: readonly Site[] = [];
  /** Where tunnels begin and end, and where somebody is digging one. */
  mouths: readonly Mouth[] = [];
  digs: readonly Structure[] = [];

  /** The materials are those of the timber in trenches and of the ground. */
  constructor(
    ground: TerrainField,
    kinds: () => readonly StructureKind[],
    solid: THREE.Material,
    soil: THREE.Material,
    things: ThingsView,
    rooms: OpenRooms,
    moving: MovingBuildings,
  ) {
    this.#ground = ground;
    this.#kinds = kinds;
    [this.#solid, this.#soil] = [solid, soil];
    [this.#things, this.#rooms, this.#moving] = [things, rooms, moving];
    this.#lines = new GroundMarks(dashShape(), ground, 2048, 0.85);
    this.#crosses = new GroundMarks(dashShape(), ground, 64, 0.95);
    this.#ghostFront.frustumCulled = this.#ghost.frustumCulled = false;
    this.#ghost.renderOrder = 2;
    this.#ghostFront.renderOrder = 1;
    this.#ghost.geometry.setDrawRange(0, 0);
    this.object.add(this.#lines.object, this.#crosses.object, this.#ghostFront, this.#ghost);
  }

  /** Takes the roof off these, and puts it back on all others. */
  openUp(ids: ReadonlySet<number>): void {
    const same = ids.size === this.#open.size && [...ids].every((id) => this.#open.has(id));
    if (same) return;
    this.#open = ids;
    for (const [id, shown] of this.#shown) this.#cut(shown, ids.has(id));
    this.#furnish();
  }

  /** Whether one looks into it. */
  isOpen(id: number): boolean {
    return this.#open.has(id);
  }

  #cut({ solid, earth, open, flags, drawn }: Shown, wanted: boolean): void {
    const away = wanted && open.length > 0;
    solid.geometry.setDrawRange(0, away ? 0 : drawn[0]);
    earth.geometry.setDrawRange(0, away ? 0 : drawn[1]);
    const all = away ? Number.POSITIVE_INFINITY : 0;
    for (const { geometry } of open) geometry.setDrawRange(0, all);
    // The pole stands on the roof.
    for (const { geometry } of flags) {
      geometry.setDrawRange(0, away ? 0 : Number.POSITIVE_INFINITY);
    }
  }

  #furnish(): void {
    const open = this.#structures.flatMap(({ id, kind, x, z, heading }) => {
      const [shown, def] = [this.#shown.get(id), this.#kinds()[kind]];
      if (!shown || !def || !this.#open.has(id)) return [];
      const [halfWidth, halfDepth] = [def.width_cm / 200, def.depth_cm / 200];
      return [{ kind: def.name, place: shown.place, x, z, heading, halfWidth, halfDepth }];
    });
    this.#things.show(open);
    this.#rooms.show(open);
  }

  /** The height of the slit that someone at this point looks through, if any. */
  slitAt(x: number, z: number): number | undefined {
    return this.#slits.find((slit) => Math.hypot(slit.x - x, slit.z - z) < 0.2)?.y;
  }

  /** How high the shots of one come from that shoots by itself. */
  gunHeight(id: number): number | undefined {
    const one = this.#structures.find((structure) => structure.id === id);
    const gun = this.#kinds()[one?.kind ?? -1]?.gun;
    return one && gun ? one.floor + gun.at_cm[2] / 100 : undefined;
  }

  get finished(): readonly Structure[] {
    return this.#structures.filter(({ finished }) => finished);
  }

  /** Finished ones that are half broken. */
  get damaged(): readonly Structure[] {
    return this.finished.filter(({ health }) => health < 50);
  }

  /** Forgets everything, for a new battle. */
  clear(): void {
    for (const id of [...this.#shown.keys()]) this.#remove(id);
    for (const wreck of this.#wrecks.splice(0)) this.#drop(wreck);
    this.#models.clear();
    this.#moving.clear();
    this.openUp(new Set());
    this.show([]);
  }

  /** Call when anything about them has changed. */
  show(structures: readonly Structure[]): void {
    this.#structures = structures;
    this.#slits = structures.flatMap(({ kind, x, z, heading, floor, finished }) => {
      const def = finished ? this.#kinds()[kind] : undefined;
      const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
      return (def?.ports ?? []).map(([right, front]) => ({
        x: x + (cos * right + sin * front) / 100,
        z: z + (sin * right - cos * front) / 100,
        y: floor + (def?.port_height_cm ?? 0) / 100,
      }));
    });
    this.#moving.show(
      structures.flatMap((structure) => {
        const name = this.#kinds()[structure.kind]?.name ?? "";
        return isMoving(name) ? [{ ...structure, name }] : [];
      }),
    );
    this.sites = structures.filter(({ kind, finished }) => !finished && this.#kinds()[kind]?.grows);
    this.mouths = mouthsAmong(structures, this.#kinds());
    this.digs = structures.filter(({ kind, finished }) => !finished && this.#kinds()[kind]?.tunnel);
    this.walls = structures.flatMap(({ owner, kind, x, z, heading, health }) => {
      const def = health > 0 ? this.#kinds()[kind] : undefined;
      if (!def) return [];
      const [wide, deep] = [def.width_cm / 200, def.depth_cm / 200];
      return [{ owner, x, z, heading, wide, deep, high: def.height_cm / 100 }];
    });
    const standing = new Set(structures.map(({ id }) => id));
    for (const id of [...this.#shown.keys()]) if (!standing.has(id)) this.#remove(id);
    for (const structure of structures) {
      const model = this.#modelOf(structure);
      if (!model) continue;
      const shown = this.#shown.get(structure.id) ?? this.#raise(structure, model);
      const { finished, health, holder } = structure;
      const done = finished ? 1 - BREAKABLE * (1 - health / 100) : health / 100;
      shown.drawn = [drawnAt(model.whole.solid, done), drawnAt(model.whole.earth, done)];
      this.#cut(shown, this.#open.has(structure.id));
      shown.flags.forEach((flag, team) => {
        flag.visible = holder !== undefined && holder % shown.flags.length === team;
      });
    }
    if (this.#open.size > 0) this.#furnish();
  }

  /** Timber and bags lie about where something fell down. Guns turn to what they shoot at. */
  react(events: readonly BattleEvent[]): void {
    for (const event of events) {
      if (event.type === "shot" && event.structure !== undefined) {
        const [dx, dz] = [event.toX - event.x, event.toZ - event.z];
        this.#moving.aim(event.structure, Math.atan2(dx, -dz));
      }
      if (event.type !== "collapse") continue;
      const kind = this.#kinds()[event.kind];
      if (!kind) continue;
      if (isMoving(kind.name)) {
        this.#moving.collapse(kind.name, event);
        continue;
      }
      const wreck = new THREE.Mesh(this.#debris(kind, event), this.#solid);
      wreck.castShadow = wreck.receiveShadow = true;
      this.object.add(wreck);
      this.#wrecks.push(wreck);
      const old = this.#wrecks.length > MOST_WRECKS ? this.#wrecks.shift() : undefined;
      if (old) this.#drop(old);
    }
  }

  /**
   * Outlines, once per frame. `pointedAt` are those that a click would mean, and
   * `attacked` are the units that the selected ones are to attack.
   */
  mark(
    selection: Selection,
    attacked: ReadonlySet<number>,
    pointedAt: ReadonlySet<number>,
    ghost: Ghost | undefined,
  ): void {
    this.#lines.start();
    this.#crosses.start();
    for (const { id, garrison, finished, kind, x, z, heading, obstacle } of this.#structures) {
      const def = this.#kinds()[kind];
      if (!def) continue;
      const held = garrison !== undefined && selection.has(garrison);
      if (pointedAt.has(id)) this.#outline(def, x, z, heading, POINTED_AT);
      else if (held) this.#outline(def, x, z, heading, SELECTED);
      else if (garrison !== undefined && attacked.has(garrison))
        this.#outline(def, x, z, heading, ATTACKED);
      else if (!finished) this.#outline(def, x, z, heading, PLANNED);
      if (!finished && stays(obstacle)) this.#cross(def, x, z, heading);
    }
    this.#showGhost(ghost);
    this.#lines.finish();
    this.#crosses.finish();
  }

  #showGhost(ghost: Ghost | undefined): void {
    const { geometry } = this.#ghost;
    const def = ghost && this.#kinds()[ghost.kind];
    if (!ghost || !def) {
      geometry.setDrawRange(0, 0);
      return;
    }
    const { x, z, heading, floor, fits } = ghost;
    const [w, h, d] = [def.width_cm / 100, def.height_cm / 100, def.depth_cm / 100];
    const moving = isMoving(def.name) ? def.name : undefined;
    const shape = moving && this.#moving.shapeOf(moving);
    // Where it does not fit, the highest ground may be far above the rest.
    const own = moving && fits ? this.#moving.heightOf(moving, ghost) : undefined;
    const high = own ?? (shape ? floor : floor + h / 2);
    this.#ghostFront.geometry = this.#ghost.geometry = shape ?? this.#block;
    this.#ghost.geometry.setDrawRange(0, Number.POSITIVE_INFINITY);
    this.#ghostPaint.color.setHex(fits ? FITS : BLOCKED);
    if (shape) this.#ghost.scale.set(1, 1, 1);
    else this.#ghost.scale.set(w, h, d);
    this.#ghost.position.set(x, high, z);
    this.#ghost.rotation.y = -heading;
    const { position, rotation, scale } = this.#ghostFront;
    position.copy(this.#ghost.position);
    rotation.copy(this.#ghost.rotation);
    scale.copy(this.#ghost.scale);
    this.#outline(def, x, z, heading, fits ? FITS : BLOCKED);
    if (!fits) this.#cross(def, x, z, heading);
  }

  /** Besides the colour, for those who cannot tell red from yellow. */
  #cross(kind: StructureKind, x: number, z: number, heading: number): void {
    const [w, d] = [kind.width_cm / 100, kind.depth_cm / 100];
    for (const turn of [-1, 1]) {
      this.#crosses.add(x, z, heading + turn * Math.atan2(w, d), 0.3, Math.hypot(w, d), BLOCKED);
    }
  }

  #outline(kind: StructureKind, x: number, z: number, heading: number, hex: number): void {
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const [w, d] = [kind.width_cm / 200 + 1.1, kind.depth_cm / 200 + 1.1];
    const put = (right: number, front: number, turn: number) => {
      const [px, pz] = [x + cos * right + sin * front, z + sin * right - cos * front];
      this.#lines.add(px, pz, heading + turn, 0.12, 0.62, hex);
    };
    const line = (half: number, at: (along: number) => void) => {
      const count = Math.round(2 * half);
      for (let i = 0; i <= count; i++) at(((2 * i) / count - 1) * (half - 0.3));
    };
    const [doorRight, doorFront, facesRight, facesFront] = kind.door ?? [0, 0, 0, 0];
    // The gap is the door.
    const side = (faces: number, right: number, front: number, turn: number) => {
      const away = turn === 0 ? front - doorFront / 100 : right - doorRight / 100;
      if (faces !== 1 || Math.abs(away) > 0.8) put(right, front, turn);
    };
    line(w, (along) => {
      side(facesFront, along, d, Math.PI / 2);
      side(-facesFront, along, -d, Math.PI / 2);
    });
    line(d, (along) => {
      side(facesRight, w, along, 0);
      side(-facesRight, -w, along, 0);
    });
  }

  #modelOf({ kind, owner }: Structure): Models | undefined {
    const def = this.#kinds()[kind];
    if (!def || isMoving(def.name)) return undefined;
    const team = owner % TEAM_COLOURS.length;
    // What people go into has a flag that says whose it is now.
    const isShelter = def.ports.length > 0 && !hasBlocks(def.name);
    const key = isShelter ? `${kind}` : `${kind} of ${team}`;
    const known = this.#models.get(key);
    if (known) return known;
    const models = isShelter
      ? { whole: structureModel(def), open: structureModel(def, true) }
      : { whole: buildingModel(def, TEAM_COLOURS[team] ?? 0) };
    this.#models.set(key, models);
    return models;
  }

  #raise({ id, kind, x, z, heading, floor }: Structure, { whole, open }: Models): Shown {
    // Turned here and not by the scene, because the ground's material expects
    // points and slopes as they are on the map.
    const place = new THREE.Matrix4().makeRotationY(-heading).setPosition(x, floor, z);
    const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
      const mesh = new THREE.Mesh(geometry.clone().applyMatrix4(place), material);
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    };
    const def = this.#kinds()[kind];
    const at = [
      (def?.width_cm ?? 0) / 260,
      (def?.height_cm ?? 0) / 100 + 0.4,
      (def?.depth_cm ?? 0) / 260,
    ] as const;
    const shown: Shown = {
      group: new THREE.Group(),
      solid: mesh(whole.solid.geometry, this.#solid),
      earth: mesh(whole.earth.geometry, this.#soil),
      open: open
        ? [mesh(open.solid.geometry, this.#solid), mesh(open.earth.geometry, this.#soil)]
        : [],
      drawn: [0, 0],
      place,
      flags: TEAM_COLOURS.map((hex) => mesh(flag(at, hex), this.#solid)),
    };
    shown.group.add(shown.solid, shown.earth, ...shown.open, ...shown.flags);
    this.object.add(shown.group);
    this.#shown.set(id, shown);
    return shown;
  }

  #remove(id: number): void {
    const shown = this.#shown.get(id);
    if (!shown) return;
    const all = [shown.solid, shown.earth, ...shown.open, ...shown.flags];
    for (const mesh of all) mesh.geometry.dispose();
    this.object.remove(shown.group);
    this.#shown.delete(id);
  }

  #drop(wreck: THREE.Mesh): void {
    wreck.geometry.dispose();
    this.object.remove(wreck);
  }

  #debris(kind: StructureKind, event: BattleEvent & { type: "collapse" }): THREE.BufferGeometry {
    const parts = new Builder();
    const [sin, cos] = [Math.sin(event.heading), Math.cos(event.heading)];
    const [w, d] = [kind.width_cm / 200, kind.depth_cm / 200];
    const seed = Math.round(event.x * 13 + event.z * 7);
    const at = (n: number, spread: number): [number, number] => {
      const [right, front] = [
        (2 * hash(seed + n, 1) - 1) * w * spread,
        (2 * hash(seed + n, 2) - 1) * d * spread,
      ];
      return [event.x + cos * right + sin * front, event.z + sin * right - cos * front];
    };
    const wood = new THREE.Color(0.15, 0.11, 0.075);
    for (let i = 0; i < 26; i++) {
      const [x, z] = at(i, 0.95);
      const [turn, half] = [hash(seed + i, 3) * Math.PI, 0.7 + 1.3 * hash(seed + i, 4)];
      const [dx, dz] = [Math.cos(turn) * half, Math.sin(turn) * half];
      const height = (sign: number, up: number) =>
        this.#ground.heightAt(x + sign * dx, z + sign * dz) + 0.1 + up * hash(seed + i, 5) ** 3;
      parts.log([x - dx, height(-1, 0), z - dz], [x + dx, height(1, 1.5), z + dz], 0.15, wood);
    }
    for (let i = 0; i < 30; i++) {
      const [x, z] = at(100 + i, 1.35);
      const turn = hash(seed + i, 6) * Math.PI;
      parts.bag([x, this.#ground.heightAt(x, z) + 0.08, z], turn, 0.6 + 0.4 * hash(i, 7));
    }
    parts.step();
    return parts.finish(["color"]).geometry;
  }
}

/** A pole on the roof with a pennant that says who is inside. */
export function flag(
  [x, y, z]: readonly [number, number, number],
  hex: number,
): THREE.BufferGeometry {
  const parts = new Builder();
  parts.log([x, y - 0.4, z], [x, y + 2.1, z], 0.035, new THREE.Color(0.12, 0.1, 0.08));
  const cloth = new THREE.BoxGeometry(1.15, 0.62, 0.03, 6, 1, 1);
  const position = cloth.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const out = position.getX(i) + 0.575;
    position.setY(i, position.getY(i) * (1 - 0.45 * out) - 0.12 * out);
    position.setZ(i, position.getZ(i) + 0.11 * Math.sin(out * 5));
  }
  cloth.computeVertexNormals();
  parts.add(cloth.translate(x + 0.6, y + 1.75, z), new THREE.Color(hex));
  parts.step();
  return parts.finish(["color"]).geometry;
}
