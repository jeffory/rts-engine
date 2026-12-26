/** Draws what has been built, is being built, or is about to be. */

import * as THREE from "three";
import type { Selection } from "../input/selection.ts";
import type { StructureKind } from "../sim/module.ts";
import type { BattleEvent } from "../sim/snapshot.ts";
import type { Structure } from "../sim/structures.ts";
import type { TerrainField } from "../terrain/field.ts";
import { hash } from "../terrain/noise.ts";
import { dashShape, GroundMarks } from "./ground-marks.ts";
import { Builder, drawnAt, type StructureModel, structureModel } from "./structure-model.ts";
import { TEAM_COLOURS } from "./unit-view.ts";

/** Damage takes this share of the model away, from the top. */
const BREAKABLE = 0.14;
/** Fire arcs are drawn this far from the walls. */
const ARC_M = 11;
const MOST_WRECKS = 24;

const SELECTED = 0xf2ead2;
const PLANNED = 0xf0dca0;
const POINTED_AT = 0xffffff;
const FITS = 0xffe9a8;
const BLOCKED = 0xe0452c;
const ATTACKED = 0xe2583a;

/** A structure, and the player whose unit is inside. */
export interface Held extends Structure {
  holder: number | undefined;
}

export interface Ghost {
  kind: number;
  x: number;
  z: number;
  heading: number;
  floor: number;
  fits: boolean;
}

interface Shown {
  group: THREE.Group;
  solid: THREE.Mesh;
  earth: THREE.Mesh;
  flags: THREE.Mesh[];
}

export class StructureView {
  readonly object = new THREE.Group();
  readonly #ground: TerrainField;
  readonly #kinds: () => readonly StructureKind[];
  readonly #solid: THREE.Material;
  readonly #soil: THREE.Material;
  readonly #models: StructureModel[] = [];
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
  });
  /** Always in the scene, so that its shader is ready. */
  readonly #ghost = new THREE.Mesh(new THREE.BoxGeometry(), this.#ghostPaint);
  #structures: readonly Held[] = [];
  /** Where people inside stand, and how high the slit in front of them is. */
  #slits: { x: number; z: number; y: number }[] = [];

  /** The materials are those of the timber in trenches and of the ground. */
  constructor(
    ground: TerrainField,
    kinds: () => readonly StructureKind[],
    solid: THREE.Material,
    soil: THREE.Material,
  ) {
    this.#ground = ground;
    this.#kinds = kinds;
    [this.#solid, this.#soil] = [solid, soil];
    this.#lines = new GroundMarks(dashShape(), ground, 2048, 0.85);
    this.#crosses = new GroundMarks(dashShape(), ground, 8, 0.95);
    this.#ghost.frustumCulled = false;
    this.#ghost.geometry.setDrawRange(0, 0);
    this.object.add(this.#lines.object, this.#crosses.object, this.#ghost);
  }

  /** The height of the slit that someone at this point looks through, if any. */
  slitAt(x: number, z: number): number | undefined {
    return this.#slits.find((slit) => Math.hypot(slit.x - x, slit.z - z) < 0.2)?.y;
  }

  get finished(): readonly Held[] {
    return this.#structures.filter(({ finished }) => finished);
  }

  /** Finished ones that are half broken. */
  get damaged(): readonly Held[] {
    return this.finished.filter(({ health }) => health < 50);
  }

  /** Forgets everything, for a new battle. */
  clear(): void {
    for (const id of [...this.#shown.keys()]) this.#remove(id);
    for (const wreck of this.#wrecks.splice(0)) this.#drop(wreck);
    this.#models.length = 0;
    this.show([]);
  }

  /** Call when anything about them has changed. */
  show(structures: readonly Held[]): void {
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
    const standing = new Set(structures.map(({ id }) => id));
    for (const id of [...this.#shown.keys()]) if (!standing.has(id)) this.#remove(id);
    for (const structure of structures) {
      const model = this.#modelOf(structure.kind);
      if (!model) continue;
      const shown = this.#shown.get(structure.id) ?? this.#raise(structure, model);
      const { finished, health, holder } = structure;
      const done = finished ? 1 - BREAKABLE * (1 - health / 100) : health / 100;
      shown.solid.geometry.setDrawRange(0, drawnAt(model.solid, done));
      shown.earth.geometry.setDrawRange(0, drawnAt(model.earth, done));
      shown.flags.forEach((flag, team) => {
        flag.visible = holder !== undefined && holder % shown.flags.length === team;
      });
    }
  }

  /** Timber and bags lie about where something fell down. */
  collapse(events: readonly BattleEvent[]): void {
    for (const event of events) {
      if (event.type !== "collapse") continue;
      const kind = this.#kinds()[event.kind];
      if (!kind) continue;
      const wreck = new THREE.Mesh(this.#debris(kind, event), this.#solid);
      wreck.castShadow = wreck.receiveShadow = true;
      this.object.add(wreck);
      this.#wrecks.push(wreck);
      const old = this.#wrecks.length > MOST_WRECKS ? this.#wrecks.shift() : undefined;
      if (old) this.#drop(old);
    }
  }

  /**
   * Outlines, once per frame. `pointedAt` is what a click would mean, and
   * `attacked` are the units that the selected ones are to attack.
   */
  mark(
    selection: Selection,
    attacked: ReadonlySet<number>,
    pointedAt: number | undefined,
    ghost: Ghost | undefined,
  ): void {
    this.#lines.start();
    this.#crosses.start();
    for (const { id, garrison, finished, kind, x, z, heading } of this.#structures) {
      const def = this.#kinds()[kind];
      if (!def) continue;
      const held = garrison !== undefined && selection.has(garrison);
      if (id === pointedAt) this.#outline(def, x, z, heading, POINTED_AT);
      else if (held) this.#outline(def, x, z, heading, SELECTED);
      else if (garrison !== undefined && attacked.has(garrison))
        this.#outline(def, x, z, heading, ATTACKED);
      else if (!finished) this.#outline(def, x, z, heading, PLANNED);
      if (held) this.#arcs(def, x, z, heading, SELECTED);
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
    geometry.setDrawRange(0, Number.POSITIVE_INFINITY);
    this.#ghostPaint.color.setHex(fits ? FITS : BLOCKED);
    this.#ghost.scale.set(w, h, d);
    this.#ghost.position.set(x, floor + h / 2, z);
    this.#ghost.rotation.y = -heading;
    this.#outline(def, x, z, heading, fits ? FITS : BLOCKED);
    if (fits) {
      this.#arcs(def, x, z, heading, FITS);
      return;
    }
    // A cross as well as a colour, for those who cannot tell red from yellow.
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
    line(w, (along) => {
      put(along, d, Math.PI / 2);
      // The gap is the door.
      if (Math.abs(along) > 0.8) put(along, -d, Math.PI / 2);
    });
    line(d, (along) => {
      put(w, along, 0);
      put(-w, along, 0);
    });
  }

  /** Where those inside can shoot, for each side that has ports. */
  #arcs(kind: StructureKind, x: number, z: number, heading: number, hex: number): void {
    const half = THREE.MathUtils.degToRad(kind.port_arc_deg / 2);
    const sides = new Set(kind.ports.map(([, , right, front]) => Math.atan2(right, front)));
    const reach = ARC_M + kind.width_cm / 200;
    for (const side of sides) {
      const count = Math.round((2 * half * reach) / 1.5);
      for (let i = 0; i <= count; i++) {
        const way = heading + side + ((2 * i) / count - 1) * half;
        const [px, pz] = [x + Math.sin(way) * reach, z - Math.cos(way) * reach];
        this.#lines.add(px, pz, way + Math.PI / 2, 0.14, 0.8, hex);
      }
      // The edges, where nobody at the next side goes on.
      for (const edge of [-half, half]) {
        const beyond = side + 2 * edge;
        const joined = [...sides].some((other) => Math.cos(other - beyond) > 0.99);
        if (joined) continue;
        for (let out = kind.width_cm / 200 + 1.5; out < reach; out += 1.7) {
          const way = heading + side + edge;
          this.#lines.add(x + Math.sin(way) * out, z - Math.cos(way) * out, way, 0.14, 0.9, hex);
        }
      }
    }
  }

  #modelOf(kind: number): StructureModel | undefined {
    const def = this.#kinds()[kind];
    if (def) this.#models[kind] ??= structureModel(def);
    return this.#models[kind];
  }

  #raise({ id, kind, x, z, heading, floor }: Structure, model: StructureModel): Shown {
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
      solid: mesh(model.solid.geometry, this.#solid),
      earth: mesh(model.earth.geometry, this.#soil),
      flags: TEAM_COLOURS.map((hex) => mesh(flag(at, hex), this.#solid)),
    };
    shown.group.add(shown.solid, shown.earth, ...shown.flags);
    this.object.add(shown.group);
    this.#shown.set(id, shown);
    return shown;
  }

  #remove(id: number): void {
    const shown = this.#shown.get(id);
    if (!shown) return;
    for (const mesh of [shown.solid, shown.earth, ...shown.flags]) mesh.geometry.dispose();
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
