/** Shows whom units are to attack, with a gun sight on the ground round them, and from where. */

import * as THREE from "three";
import { headingTo } from "../input/facing.ts";
import type { Frame } from "../sim/interpolator.ts";
import type { Target } from "../sim/routes.ts";
import { isInside, kindIn } from "../sim/snapshot.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashShape, GroundMarks, headShape } from "./ground-marks.ts";

export interface Sight {
  x: number;
  z: number;
  radius: number;
  /** In a structure. That is outlined instead. */
  inside: boolean;
}

/** Between the outermost of them and the ring. */
const ROOM_M = 1.3;
const MOST_M = 10;
/** Whoever is this far from the others does not count. */
const ASTRAY_M = 12;

/** The ring has a gap on each side, with a line across it. */
const GAP_M = 1.5;
const LINE_M = 1.9;
const WIDTH_M = 0.18;
/** In each quarter of the ring. */
const DASHES = 5;
/** It is not drawn where the ground is this much higher or lower, per metre. */
const STEEP = 0.75;
/** How fast it closes in on them and follows them, and how wide it is at first. */
const EASE_SECONDS = 0.12;
const OPEN = 1.6;

/** The arrowhead at the end of a route, which points at them. */
const HEAD_M = 1.5;

/** One for each unit, however many are to attack it. */
export function sightsOn(
  frame: Frame,
  targets: ReadonlySet<number>,
  radiusOf: (kind: number) => number,
): Map<number, Sight> {
  const members = new Map<number, number[]>();
  for (let i = 0; targets.size > 0 && i < frame.count; i++) {
    const unit = frame.unitIds[i] ?? -1;
    if (!targets.has(unit)) continue;
    const known = members.get(unit);
    if (known) known.push(i);
    else members.set(unit, [i]);
  }
  const sights = new Map<number, Sight>();
  for (const [unit, all] of members) {
    const [first = 0] = all;
    const packed = frame.packed[first] ?? 0;
    const [middleX, middleZ] = [median(all, frame.x), median(all, frame.z)];
    const away = (i: number, x: number, z: number) =>
      Math.hypot((frame.x[i] ?? 0) - x, (frame.z[i] ?? 0) - z);
    const together = all.filter((i) => away(i, middleX, middleZ) < ASTRAY_M);
    const [x, z] = [between(together, frame.x), between(together, frame.z)];
    const spread = Math.max(0, ...together.map((i) => away(i, x, z)));
    const radius = Math.min(MOST_M, spread + radiusOf(kindIn(packed)) + ROOM_M);
    sights.set(unit, { x, z, radius, inside: isInside(packed) });
  }
  return sights;
}

function median(all: readonly number[], at: Float32Array): number {
  const values = all.map((i) => at[i] ?? 0).sort((a, b) => a - b);
  return values[values.length >> 1] ?? 0;
}

/** Halfway between the two who are furthest apart. */
function between(all: readonly number[], at: Float32Array): number {
  const values = all.map((i) => at[i] ?? 0);
  return (Math.min(...values) + Math.max(...values)) / 2;
}

export class TargetMarks {
  readonly object = new THREE.Group();
  readonly #ground: TerrainField;
  readonly #sights: GroundMarks;
  readonly #heads: GroundMarks;
  #targets: readonly Target[] = [];
  #units: ReadonlySet<number> = new Set();
  #shown = new Map<number, Sight>();

  constructor(ground: TerrainField) {
    this.#ground = ground;
    this.#sights = new GroundMarks(dashShape(), ground, 2048, 0.95);
    this.#heads = new GroundMarks(headShape(), ground, 256, 0.95);
    this.object.add(this.#sights.object, this.#heads.object);
  }

  /** Whom to mark. There may be several entries for the same unit. */
  mark(targets: readonly Target[]): void {
    this.#targets = targets;
    this.#units = new Set(targets.map(({ unit }) => unit));
  }

  get units(): ReadonlySet<number> {
    return this.#units;
  }

  /** What is on the ground at this moment, by unit. */
  get shown(): ReadonlyMap<number, Readonly<Sight>> {
    return this.#shown;
  }

  update(frame: Frame, radiusOf: (kind: number) => number, seconds: number, hex: number): void {
    const near = 1 - Math.exp(-seconds / EASE_SECONDS);
    const ease = (a: number, b: number) => a + (b - a) * near;
    const shown = new Map<number, Sight>();
    this.#sights.start();
    for (const [unit, to] of sightsOn(frame, this.#units, radiusOf)) {
      const from = this.#shown.get(unit) ?? { ...to, radius: OPEN * to.radius };
      const [x, z] = [ease(from.x, to.x), ease(from.z, to.z)];
      const sight = { ...to, x, z, radius: ease(from.radius, to.radius) };
      shown.set(unit, sight);
      if (!sight.inside) this.#draw(sight, hex);
    }
    this.#shown = shown;
    this.#sights.finish();

    this.#heads.start();
    for (const { unit, from } of this.#targets) {
      const sight = shown.get(unit);
      if (!sight || !from) continue;
      const [x, z] = from;
      const heading = headingTo({ x, z }, sight);
      const ahead = HEAD_M / 2;
      const [dx, dz] = [Math.sin(heading) * ahead, -Math.cos(heading) * ahead];
      this.#heads.add(x + dx, z + dz, heading, HEAD_M, HEAD_M, hex);
    }
    this.#heads.finish();
  }

  #draw({ x, z, radius }: Sight, hex: number): void {
    const height = (x: number, z: number) => this.#ground.heightAt(x, z);
    const level = height(x, z);
    const put = (turn: number, along: number, length: number) => {
      const [atX, atZ] = [x + Math.sin(turn) * radius, z - Math.cos(turn) * radius];
      if (Math.abs(height(atX, atZ) - level) > STEEP * radius) return;
      const heading = turn + along;
      const [dx, dz] = [(Math.sin(heading) * length) / 2, (-Math.cos(heading) * length) / 2];
      // On a slope it takes a longer one to reach the next.
      const rise = height(atX + dx, atZ + dz) - height(atX - dx, atZ - dz);
      this.#sights.add(atX, atZ, heading, WIDTH_M, Math.hypot(length, rise), hex);
    };
    const quarter = Math.PI / 2;
    const gap = GAP_M / 2 / radius;
    const dash = (quarter - 2 * gap) / DASHES;
    for (let side = 0; side < 4; side++) {
      put(side * quarter, 0, LINE_M);
      for (let i = 0; i < DASHES; i++) {
        // A little longer than their share, so that the ring has no cracks.
        put(side * quarter + gap + (i + 0.5) * dash, quarter, dash * radius * 1.03);
      }
    }
  }
}
