/**
 * Shows before a click what would come of throwing something: a line round what it
 * covers, and a ring as far away as they can throw it. For smoke also what the
 * enemies that we know of would not see any more, between two pale lines for each,
 * and for a grenade from where it would come.
 */

import * as THREE from "three";
import type { Load, ThrowPlan } from "../sim/throws.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashShape, GroundMarks } from "./ground-marks.ts";
import { ring } from "./rings.ts";

interface Point {
  x: number;
  z: number;
}

const AMBER = 0xf0b040;
const RED = 0xe2583a;
const PALE = 0xf2ead2;
/** Behind the smoke this much of the ground is shown as hidden. */
const HIDES_M = 45;
/** For enemies up to this far away from it, and for so many at most. */
const NEAR_M = 75;
const MOST_ENEMIES = 4;
/** One can look through this many metres of smoke, so its rim hides nothing. */
const THIN_M = 1.5;

export class ThrowMarks {
  readonly object: THREE.Group;
  readonly #lines: GroundMarks;
  readonly #ground: TerrainField;
  #shown: ThrowPlan | undefined;
  #enemies: readonly Point[] = [];

  constructor(ground: TerrainField) {
    this.#ground = ground;
    this.#lines = new GroundMarks(dashShape(), ground, 2048, 0.95);
    // On top of smoke that is there already.
    this.#lines.object.renderOrder = 6;
    this.object = new THREE.Group().add(this.#lines.object);
  }

  /** What is shown now, for tests. */
  get shown(): ThrowPlan | undefined {
    return this.#shown;
  }

  /** Call once per drawn frame. The same lists again mean that nothing has changed. */
  show(what: Load, plan: ThrowPlan | undefined, enemies: readonly Point[]): void {
    if (plan === this.#shown && (!plan || enemies === this.#enemies)) return;
    [this.#shown, this.#enemies] = [plan, enemies];
    this.#lines.start();
    if (plan) {
      const { places, from, reach, ready } = plan;
      const hex = ready === "ready" ? AMBER : RED;
      this.#reach(from, reach, ready === "too-far" ? RED : AMBER);
      if (what === "grenade") {
        for (const at of places) {
          ring(this.#lines, this.#ground, at, at.wide, 0.2, hex);
          if (ready === "ready") this.#way(from, at, at.wide);
        }
      } else {
        this.#outline(places, hex);
        if (ready === "ready")
          for (const enemy of near(places, enemies)) this.#hidden(places, enemy);
      }
    }
    this.#lines.finish();
  }

  #outline(clouds: ThrowPlan["places"], hex: number): void {
    for (const one of clouds) {
      const count = Math.round((2 * Math.PI * one.wide) / 0.8);
      for (let k = 0; k < count; k++) {
        const turn = (k / count) * 2 * Math.PI;
        const [x, z] = [one.x + Math.sin(turn) * one.wide, one.z - Math.cos(turn) * one.wide];
        const within = clouds.some((it) => it !== one && Math.hypot(x - it.x, z - it.z) < it.wide);
        if (!within) this.#add(x, z, turn + Math.PI / 2, 0.24, 0.86, hex);
      }
    }
  }

  /** From whoever would throw it to the edge of what it covers. */
  #way(from: Point, to: Point, wide: number): void {
    const [dx, dz] = [to.x - from.x, to.z - from.z];
    const far = Math.hypot(dx, dz);
    for (let d = 1.5; d < far - wide; d += 1.8) {
      const [x, z] = [from.x + (dx / far) * d, from.z + (dz / far) * d];
      this.#add(x, z, Math.atan2(dx, -dz), 0.13, 0.9, AMBER);
    }
  }

  #reach({ x, z }: Point, radius: number, hex: number): void {
    const count = Math.round((2 * Math.PI * radius) / 2.6);
    for (let k = 0; k < count; k++) {
      const turn = (k / count) * 2 * Math.PI;
      const [px, pz] = [x + Math.sin(turn) * radius, z - Math.cos(turn) * radius];
      this.#add(px, pz, turn + Math.PI / 2, 0.14, 1.3, hex);
    }
  }

  #hidden(clouds: ThrowPlan["places"], { x, z }: Point): void {
    for (const { turn, from } of shadowOf(clouds, { x, z })) {
      for (let d = from; d < from + HIDES_M; d += 1.7) {
        this.#add(x + Math.sin(turn) * d, z - Math.cos(turn) * d, turn, 0.15, 1, PALE);
      }
    }
  }

  #add(x: number, z: number, heading: number, wide: number, long: number, hex: number): void {
    const { size } = this.#ground;
    if (x < 1 || z < 1 || x > size - 1 || z > size - 1) return;
    this.#lines.add(x, z, heading, wide, long, hex);
  }
}

/** The nearest enemies, without those who would be in the smoke themselves. */
function near(clouds: ThrowPlan["places"], enemies: readonly Point[]): Point[] {
  const [middle] = clouds;
  if (!middle) return [];
  const far = ({ x, z }: Point) => Math.hypot(x - middle.x, z - middle.z);
  const within = ({ x, z }: Point) => clouds.some((c) => Math.hypot(c.x - x, c.z - z) < c.wide);
  const all = enemies.filter((enemy) => far(enemy) < NEAR_M && !within(enemy));
  return all.sort((a, b) => far(a) - far(b)).slice(0, MOST_ENEMIES);
}

/** The two edges of what smoke hides from somebody, and how far from them each begins. */
export function shadowOf(
  clouds: ThrowPlan["places"],
  { x, z }: Point,
): { turn: number; from: number }[] {
  const [first] = clouds;
  if (!first) return [];
  const ahead = Math.atan2(first.x - x, z - first.z);
  const edges = clouds.flatMap((cloud) => {
    const far = Math.hypot(cloud.x - x, cloud.z - z);
    const turn = Math.atan2(cloud.x - x, z - cloud.z) - ahead;
    const off = Math.atan2(Math.sin(turn), Math.cos(turn));
    const half = Math.asin(Math.min(1, Math.sqrt(cloud.wide ** 2 - THIN_M ** 2) / far));
    const from = Math.sqrt(Math.max(0, far ** 2 - cloud.wide ** 2));
    return [
      { turn: ahead + off - half, from },
      { turn: ahead + off + half, from },
    ];
  });
  edges.sort((a, b) => a.turn - b.turn);
  const [left, right] = [edges[0], edges.at(-1)];
  return left && right ? [left, right] : [];
}
