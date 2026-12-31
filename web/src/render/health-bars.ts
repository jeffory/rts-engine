/**
 * Health above units: one bar for each, with a part for every member it began
 * with, and beside it the numbers of its groups. A structure has a wider one in
 * one piece, and whoever is inside is above that. Drawn in whole pixels on top
 * of the picture, so that it stays sharp.
 */

import * as THREE from "three";
import { outline } from "../icons.ts";
import { RANK_SIGNS, signOf } from "../sight/rank.ts";
import type { Frame } from "../sim/interpolator.ts";
import type { StructureKind, UnitKind } from "../sim/module.ts";
import { healthIn, isCompanion, isInside, kindIn, ownerIn } from "../sim/snapshot.ts";
import type { Structure } from "../sim/structures.ts";
import type { TerrainField } from "../terrain/field.ts";
import { label } from "../words.ts";
import { flightOf, flownOver } from "./aloft.ts";
import { Glyphs } from "./glyphs.ts";
import { prepareInstances, uploadInstances } from "./instances.ts";
import type { WhereDrawn } from "./trench-places.ts";

/** Two for each of 400 members, a plate for every unit, and three for a structure. */
const MOST_RECTANGLES = 1536;
/** In pixels of the page, without the border. */
const [WIDTH, HEIGHT, BORDER] = [63, 6, 1];
/** The same for a structure, and how far above its roof that is, in metres. */
const [ROOF_WIDTH, ROOF_ROOM_M] = [91, 0.7];
/** Between the bar of a structure and that of whoever is inside. */
const STACKED = 4;
/** How far above the ground it floats: a person, and more for big vehicles. */
const [HEADROOM_M, PER_RADIUS] = [2.4, 0.9];
/** That of those who fly begins this far below them. */
const BELOW_M = 1.6;

/** The piece of a bar for what goes along with a unit, and the gap before it, as shares. */
const [ALONG, BEFORE] = [0.2, 0.04];

/** Between the bar and the first number, and between two numbers. */
const APART = 1;

const PLATE = 0x14110d;
const PALE = 0xf6f1e2;
const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
const BUILDING = "building";
/** Health, and behind it the part that someone still alive has lost. */
interface Paint {
  full: number;
  lost: number;
}
export const ENEMY: Paint = { full: 0xe8503a, lost: 0x6b2a20 };
const GOOD: Paint = { full: 0x86d957, lost: 0x3d5a2b };
const HURT: Paint = { full: 0xecc443, lost: 0x665522 };
const CRITICAL: Paint = { full: 0xf0862e, lost: 0x6b3f1a };

/** One unit's bar, in pixels of the page. */
export interface Bar {
  unit: number;
  owner: number;
  /** The middle of its lower edge. */
  x: number;
  y: number;
  /** How many it began with, and the health of those left, best first. */
  members: number;
  health: number[];
  /** Of what goes along with them, or 0 if that is lost. Undefined if nothing does. */
  companion: number | undefined;
  /** The numbers of the player's groups that it is in. */
  groups: readonly number[];
  kind: number;
  /** The structure whose bar it is above, because it is inside. */
  within: number | undefined;
  /** What it got for its fights, or 0. */
  level: number;
}

/** The bar of a structure. */
export interface Roof {
  structure: number;
  /** Whoever holds it, or else whoever built it. */
  owner: number;
  x: number;
  y: number;
  health: number;
}

/** Whose health is shown, and what is known about them. */
export interface Shown {
  has(unit: number): boolean;
  groupsOf(unit: number): readonly number[];
  /** Finished ones. */
  structures: readonly Structure[];
}

/** One part of the bar for everyone alive. The dead leave the end of it empty. */
export function segments(
  health: readonly number[],
  members: number,
  width: number,
): { left: number; width: number; filled: number }[] {
  const step = Math.floor((width + 1) / members);
  const full = members === 1 ? width : step - 1;
  return [...health]
    .sort((a, b) => b - a)
    .map((percent, i) => ({
      left: i * step,
      width: full,
      filled: Math.max(1, Math.round((full * percent) / 100)),
    }));
}

/** All pieces of a unit's bar: the people, and what goes along with them. */
export function piecesOf(
  { members, health, companion }: Pick<Bar, "members" | "health" | "companion">,
  width: number,
): { left: number; width: number; filled: number; percent: number }[] {
  const along = companion === undefined ? 0 : Math.round(ALONG * width);
  const gap = along && Math.max(2, Math.round(BEFORE * width));
  const own = strengthOf(health, members);
  const people = segments(health, members, width - along - gap);
  const pieces = people.map((piece) => ({ ...piece, percent: own }));
  if (!companion) return pieces;
  const filled = Math.max(1, Math.round((along * companion) / 100));
  return [...pieces, { left: width - along, width: along, filled, percent: companion }];
}

/** What is left of a unit, in percent of what it began with. */
export function strengthOf(health: readonly number[], members: number): number {
  return health.reduce((sum, percent) => sum + percent, 0) / members;
}

function paintFor(strength: number, enemy: boolean): Paint {
  if (enemy) return ENEMY;
  return strength > 60 ? GOOD : strength > 30 ? HURT : CRITICAL;
}

export class HealthBars {
  readonly object = new THREE.Group();
  readonly #bars: THREE.InstancedMesh;
  readonly #words = new Glyphs(() => this.#vocabulary(), {
    [BUILDING]: outline("bunker"),
    ...Object.fromEntries(RANK_SIGNS.map((name) => [name, outline(name)])),
  });
  /** What is on the screen now. */
  bars: Bar[] = [];
  roofs: Roof[] = [];
  /** What can be written, and the kinds of units that it was made for. */
  #known: { kinds: readonly UnitKind[]; words: string[] } | undefined;
  readonly #page = new THREE.Vector2(1, 1);
  readonly #kinds: () => readonly UnitKind[];
  readonly #buildings: () => readonly StructureKind[];
  readonly #ground: TerrainField;
  readonly #player: number;

  constructor(
    ground: TerrainField,
    kinds: () => readonly UnitKind[],
    buildings: () => readonly StructureKind[],
    player: number,
  ) {
    this.#ground = ground;
    this.#buildings = buildings;
    this.#player = player;
    this.#kinds = kinds;
    const shape = new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0);
    const material = new THREE.ShaderMaterial({
      uniforms: { page: { value: this.#page } },
      // The copies are placed in pixels, from the top left corner.
      vertexShader: `
        uniform vec2 page;
        varying vec3 vColour;
        void main() {
          vec2 at = (instanceMatrix * vec4(position, 1.0)).xy / page;
          gl_Position = vec4(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0.0, 1.0);
          vColour = instanceColor;
        }`,
      fragmentShader: `
        varying vec3 vColour;
        void main() {
          gl_FragColor = vec4(vColour, 1.0);
          #include <colorspace_fragment>
        }`,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
    this.#bars = new THREE.InstancedMesh(shape, material, MOST_RECTANGLES);
    prepareInstances(this.#bars);
    this.#bars.renderOrder = 100;
    this.object.add(this.#bars, this.#words.object);
  }

  /** `size` is that of the page and `ratio` the real pixels in each of its own. */
  update(
    frame: Frame,
    shown: Shown,
    lens: THREE.PerspectiveCamera,
    size: { width: number; height: number },
    ratio: number,
    whereDrawn: WhereDrawn,
  ): void {
    this.roofs = this.#over(shown.structures, lens, size);
    this.bars = this.#gather(frame, shown, lens, size, whereDrawn);
    this.#bars.count = 0;
    this.#page.set(size.width * ratio, size.height * ratio);
    this.#words.start(size.width * ratio, size.height * ratio, ratio);
    const px = (length: number) => Math.max(1, Math.round(length * ratio));
    const [width, height, border] = [px(WIDTH), px(HEIGHT), px(BORDER)];
    const plate = (left: number, top: number, width: number) =>
      this.#add(left - border, top - border, width + 2 * border, height + 2 * border, PLATE);
    for (const { owner, x, y, health } of this.roofs) {
      const wide = px(ROOF_WIDTH);
      const left = Math.round(x * ratio - wide / 2);
      const top = Math.round(y * ratio) - height - border;
      plate(left, top, wide);
      const paint = paintFor(health, owner !== this.#player);
      this.#add(left, top, wide, height, paint.lost);
      this.#add(left, top, Math.max(1, Math.round((wide * health) / 100)), height, paint.full);
      this.#write([BUILDING], left - border - px(APART), top + height / 2);
    }
    for (const bar of this.bars) {
      const { owner, x, y, groups, kind, within, level } = bar;
      const left = Math.round(x * ratio - width / 2);
      const up = within === undefined ? 0 : height + 2 * border + px(STACKED);
      const top = Math.round(y * ratio) - height - border - up;
      plate(left, top, width);
      if (within !== undefined) this.#name(kind, left + width / 2, top - border);
      for (const part of piecesOf(bar, width)) {
        const paint = paintFor(part.percent, owner !== this.#player);
        this.#add(left + part.left, top, part.width, height, paint.lost);
        this.#add(left + part.left, top, part.filled, height, paint.full);
      }
      this.#write(groups.map(String), left - border - px(APART), top + height / 2);
      const sign = signOf(level);
      const right = left + width + border + px(APART);
      if (sign) this.#write([sign], right + this.#words.width(sign), top + height / 2);
    }
    uploadInstances(this.#bars);
    this.#words.finish();
  }

  /** Everything that may have to be written in this battle. */
  #vocabulary(): readonly string[] {
    const kinds = this.#kinds();
    if (this.#known?.kinds !== kinds) {
      const names = kinds.map(({ name }) => label(name, 1));
      this.#known = { kinds, words: [...DIGITS, BUILDING, ...RANK_SIGNS, ...names] };
    }
    return this.#known.words;
  }

  /** Puts words to the left of a point, in their order. */
  #write(words: readonly string[], right: number, middle: number): void {
    const top = Math.round(middle - this.#words.line / 2);
    let left = right;
    for (const word of [...words].reverse()) {
      left -= this.#words.width(word);
      this.#words.add(word, left, top, PALE);
    }
  }

  /** Nobody can see who is inside, so it says so above a point. */
  #name(kind: number, middle: number, bottom: number): void {
    const name = label(this.#kinds()[kind]?.name ?? "", 1);
    const left = Math.round(middle - this.#words.width(name) / 2);
    this.#words.add(name, left, bottom - this.#words.line, PALE);
  }

  /** One bar above the roof of each structure. */
  #over(
    structures: readonly Structure[],
    lens: THREE.PerspectiveCamera,
    size: { width: number; height: number },
  ): Roof[] {
    const roofs: Roof[] = [];
    for (const { id, kind, x, z, floor, health, owner, holder } of structures) {
      const roof = floor + (this.#buildings()[kind]?.height_cm ?? 0) / 100;
      point.set(x, roof + ROOF_ROOM_M, z).project(lens);
      if (point.z > 1) continue;
      roofs.push({
        structure: id,
        owner: holder ?? owner,
        x: ((point.x + 1) / 2) * size.width,
        y: ((1 - point.y) / 2) * size.height,
        health,
      });
    }
    return roofs;
  }

  /** One bar for each of the units, over the middle of its members. */
  #gather(
    frame: Frame,
    shown: Shown,
    lens: THREE.PerspectiveCamera,
    size: { width: number; height: number },
    whereDrawn: WhereDrawn,
  ): Bar[] {
    const units = new Map<
      number,
      Bar & { sum: THREE.Vector3; radius: number; inside: boolean; flight: number | undefined }
    >();
    for (let i = 0; i < frame.count; i++) {
      const unit = frame.unitIds[i] ?? -1;
      if (!shown.has(unit)) continue;
      const packed = frame.packed[i] ?? 0;
      let bar = units.get(unit);
      if (!bar) {
        const kind = this.#kinds()[kindIn(packed)];
        bar = {
          unit,
          owner: ownerIn(packed),
          x: 0,
          y: 0,
          members: kind?.members ?? 1,
          health: [],
          // An enemy's may only be out of sight. Then its place stays empty, too.
          companion: kind?.companion == null ? undefined : 0,
          groups: shown.groupsOf(unit),
          kind: kindIn(packed),
          within: undefined,
          level: frame.learned.get(unit)?.level ?? 0,
          sum: new THREE.Vector3(),
          radius: (kind?.radius_cm ?? 40) / 100,
          inside: isInside(packed),
          flight: flightOf(kind),
        };
        units.set(unit, bar);
      }
      const [x, z] = [frame.x[i] ?? 0, frame.z[i] ?? 0];
      // Only vehicles are this wide, and they drive over trenches.
      const stands = bar.radius > 1 ? this.#ground.bridged(x, z) : this.#ground.belowWreck(x, z);
      const { flight } = bar;
      const y = flight === undefined ? stands : flownOver(this.#ground, x, z) + flight - BELOW_M;
      const drawn = whereDrawn(frame.ids[i] ?? -1);
      point.set(drawn?.x ?? x, drawn?.y ?? y, drawn?.z ?? z);
      if (isCompanion(packed)) {
        bar.companion = healthIn(frame.state[i] ?? 0);
        // The people come first, and it is over them if any can be seen.
        if (bar.health.length === 0) bar.sum.copy(point);
        continue;
      }
      bar.sum.add(point);
      bar.health.push(healthIn(frame.state[i] ?? 0));
    }
    const bars: Bar[] = [];
    const within = new Map(
      shown.structures.map(({ id, garrison }) => [
        garrison,
        this.roofs.find(({ structure }) => structure === id),
      ]),
    );
    for (const { sum, radius, inside, flight: _, ...bar } of units.values()) {
      bar.health.sort((a, b) => b - a);
      const roof = inside ? within.get(bar.unit) : undefined;
      if (roof) {
        bars.push({ ...bar, x: roof.x, y: roof.y, within: roof.structure });
        continue;
      }
      point.copy(sum).divideScalar(Math.max(1, bar.health.length));
      // Those in a structure are nowhere to be seen. Theirs is above the roof.
      if (inside) point.y = this.#ground.heightAt(point.x, point.z);
      point.y += HEADROOM_M + PER_RADIUS * radius;
      point.project(lens);
      if (point.z > 1) continue;
      bar.x = ((point.x + 1) / 2) * size.width;
      bar.y = ((1 - point.y) / 2) * size.height;
      bars.push(bar);
    }
    return bars;
  }

  #add(left: number, top: number, width: number, height: number, hex: number): void {
    const bars = this.#bars;
    if (bars.count === MOST_RECTANGLES) return;
    bars.setMatrixAt(bars.count, matrix.makeScale(width, height, 1).setPosition(left, top, 0));
    bars.setColorAt(bars.count, colour.setHex(hex));
    bars.count++;
  }
}

const point = new THREE.Vector3();
const matrix = new THREE.Matrix4();
const colour = new THREE.Color();
