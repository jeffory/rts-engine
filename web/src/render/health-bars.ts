/**
 * Health above units: one bar for each, with a part for every member it began
 * with, and beside it the numbers of its groups. Drawn in whole pixels on top of
 * the picture, so that it stays sharp.
 */

import * as THREE from "three";
import type { Frame } from "../sim/interpolator.ts";
import type { UnitKind } from "../sim/module.ts";
import { healthIn, isInside, kindIn, ownerIn } from "../sim/snapshot.ts";
import type { TerrainField } from "../terrain/field.ts";
import { Glyphs } from "./glyphs.ts";
import { prepareInstances, uploadInstances } from "./instances.ts";
import type { WhereDrawn } from "./trench-places.ts";

/** Two for each of 400 members, and a plate for every unit. */
const MOST_RECTANGLES = 1536;
/** In pixels of the page, without the border. */
const [WIDTH, HEIGHT, BORDER] = [63, 6, 1];
/** How far above the ground it floats: a person, and more for big vehicles. */
const [HEADROOM_M, PER_RADIUS] = [2.4, 0.9];

/** Between the bar and the first number, and between two numbers. */
const APART = 1;

const PLATE = 0x14110d;
const PALE = 0xf6f1e2;
const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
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
  /** The numbers of the player's groups that it is in. */
  groups: readonly number[];
}

/** Whose health is shown, and what is known about them. */
export interface Shown {
  has(unit: number): boolean;
  groupsOf(unit: number): readonly number[];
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
  readonly #words = new Glyphs(() => DIGITS);
  /** What is on the screen now. */
  bars: Bar[] = [];
  readonly #page = new THREE.Vector2(1, 1);
  readonly #kinds: () => readonly UnitKind[];
  readonly #ground: TerrainField;
  readonly #player: number;

  constructor(ground: TerrainField, kinds: () => readonly UnitKind[], player: number) {
    this.#ground = ground;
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
    this.bars = this.#gather(frame, shown, lens, size, whereDrawn);
    this.#bars.count = 0;
    this.#page.set(size.width * ratio, size.height * ratio);
    this.#words.start(size.width * ratio, size.height * ratio, ratio);
    const px = (length: number) => Math.max(1, Math.round(length * ratio));
    const [width, height, border] = [px(WIDTH), px(HEIGHT), px(BORDER)];
    for (const { owner, x, y, members, health, groups } of this.bars) {
      const left = Math.round(x * ratio - width / 2);
      const top = Math.round(y * ratio) - height - border;
      this.#add(left - border, top - border, width + 2 * border, height + 2 * border, PLATE);
      const paint = paintFor(strengthOf(health, members), owner !== this.#player);
      for (const part of segments(health, members, width)) {
        this.#add(left + part.left, top, part.width, height, paint.lost);
        this.#add(left + part.left, top, part.filled, height, paint.full);
      }
      this.#number(groups, left - border - px(APART), top + height / 2);
    }
    uploadInstances(this.#bars);
    this.#words.finish();
  }

  /** Puts the numbers to the left of a point, the smallest first. */
  #number(groups: readonly number[], right: number, middle: number): void {
    const top = Math.round(middle - this.#words.line / 2);
    let left = right;
    for (let i = groups.length - 1; i >= 0; i--) {
      const digit = String(groups[i]);
      left -= this.#words.width(digit);
      this.#words.add(digit, left, top, PALE);
    }
  }

  /** One bar for each of the units, over the middle of its members. */
  #gather(
    frame: Frame,
    shown: Shown,
    lens: THREE.PerspectiveCamera,
    size: { width: number; height: number },
    whereDrawn: WhereDrawn,
  ): Bar[] {
    const units = new Map<number, Bar & { sum: THREE.Vector3; radius: number; inside: boolean }>();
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
          groups: shown.groupsOf(unit),
          sum: new THREE.Vector3(),
          radius: (kind?.radius_cm ?? 40) / 100,
          inside: isInside(packed),
        };
        units.set(unit, bar);
      }
      const [x, z] = [frame.x[i] ?? 0, frame.z[i] ?? 0];
      // Only vehicles are this wide, and they drive over trenches.
      const y = bar.radius > 1 ? this.#ground.bridged(x, z) : this.#ground.belowWreck(x, z);
      const drawn = whereDrawn(frame.ids[i] ?? -1);
      bar.sum.add(point.set(drawn?.x ?? x, drawn?.y ?? y, drawn?.z ?? z));
      bar.health.push(healthIn(frame.state[i] ?? 0));
    }
    const bars: Bar[] = [];
    for (const { sum, radius, inside, ...bar } of units.values()) {
      point.copy(sum).divideScalar(bar.health.length);
      // Those in a structure are nowhere to be seen. Theirs is above the roof.
      if (inside) point.y = this.#ground.heightAt(point.x, point.z);
      point.y += HEADROOM_M + PER_RADIUS * radius;
      point.project(lens);
      if (point.z > 1) continue;
      bar.x = ((point.x + 1) / 2) * size.width;
      bar.y = ((1 - point.y) / 2) * size.height;
      bar.health.sort((a, b) => b - a);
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
