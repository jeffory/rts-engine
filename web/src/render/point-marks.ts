/** The points of a match on the ground, and where the chosen buildings send new units. */

import * as THREE from "three";
import type { PointView, Whose } from "../match/stand.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashesAlong } from "./dashes.ts";
import { dashShape, GroundMarks, ringShape } from "./ground-marks.ts";
import { flag } from "./structure-view.ts";
import { TEAM_COLOURS } from "./unit-view.ts";

const OURS = 0xf2ead2;
const THEIRS = 0xe2583a;
const NOBODYS = 0xa9a493;
const colourOf = (whose: Whose | undefined): number =>
  whose === undefined ? NOBODYS : whose === "ours" ? OURS : THEIRS;

/** The cloth of a flag that nobody has put up. */
const BARE = 0x6f6a5c;
const FLAG_SCALE = 2.2;
const [DASH_M, GAP_M] = [2.6, 1.7];
/** How wide the line is, and the part of it that somebody has already taken. */
const [THIN_M, THICK_M] = [0.18, 0.5];
const BLINK_S = 0.5;

interface Spot {
  x: number;
  z: number;
}

interface Rally {
  from: Spot;
  to: Spot;
}

export class PointMarks {
  readonly object = new THREE.Group();
  readonly #ground: TerrainField;
  readonly #rings: GroundMarks;
  readonly #way: GroundMarks;
  readonly #end: GroundMarks;
  /** Made once, because nothing may be made in the middle of a battle. */
  readonly #cloths: Readonly<Record<Whose | "nobody", THREE.BufferGeometry>>;
  readonly #solid: THREE.Material;
  readonly #flags: THREE.Mesh[] = [];
  #points: readonly PointView[] = [];
  #rallies: readonly Rally[] = [];
  #seconds = 0;

  /** `solid` is the material of things with coloured corners. */
  constructor(ground: TerrainField, solid: THREE.Material) {
    [this.#ground, this.#solid] = [ground, solid];
    const [ours = 0, theirs = 0] = TEAM_COLOURS;
    this.#cloths = {
      ours: flag([0, 0, 0], ours),
      theirs: flag([0, 0, 0], theirs),
      nobody: flag([0, 0, 0], BARE),
    };
    this.#rings = new GroundMarks(dashShape(), ground, 1024, 0.85);
    this.#way = new GroundMarks(dashShape(), ground, 1024, 0.85);
    this.#end = new GroundMarks(ringShape(0.78, 1), ground, 16, 0.95);
    this.object.add(this.#rings.object, this.#way.object, this.#end.object);
  }

  /** What there is now. Without points it is no match. */
  show(points: readonly PointView[], rallies: readonly Rally[]): void {
    this.#points = points;
    this.#rallies = rallies;
    while (this.#flags.length < points.length) {
      const flag = new THREE.Mesh(this.#cloths.nobody, this.#solid);
      flag.scale.setScalar(FLAG_SCALE);
      flag.castShadow = true;
      this.#flags.push(flag);
      this.object.add(flag);
    }
    this.#flags.forEach((flag, i) => {
      const point = points[i];
      flag.visible = point !== undefined;
      if (point) flag.geometry = this.#cloths[point.owner ?? "nobody"];
    });
  }

  /** Call once per drawn frame. */
  frame(seconds: number): void {
    this.#seconds += seconds;
    const bright = this.#seconds % (2 * BLINK_S) < BLINK_S;
    this.#rings.start();
    this.#points.forEach((point, i) => {
      this.#flags[i]?.position.set(point.x, this.#ground.heightAt(point.x, point.z), point.z);
      this.#ring(point, bright);
    });
    this.#rings.finish();
    this.#way.start();
    this.#end.start();
    const ends = new Set<string>();
    for (const { from, to } of this.#rallies) {
      const line: [number, number][] = [
        [from.x, from.z],
        [to.x, to.z],
      ];
      for (const { x, z, heading } of dashesAlong(line, GAP_M)) {
        this.#way.add(x, z, heading, 0.16, 0.9, OURS);
      }
      // Most of them send everybody to one place.
      const end = `${to.x} ${to.z}`;
      if (!ends.has(end)) this.#end.add(to.x, to.z, 0, 1.2, 1.2, OURS);
      ends.add(end);
    }
    this.#way.finish();
    this.#end.finish();
  }

  /** It fills up clockwise from the north while somebody takes it. */
  #ring(point: PointView, bright: boolean): void {
    const { x, z, radius, owner, taker, share, foughtOver } = point;
    const count = Math.round((2 * Math.PI * radius) / DASH_M);
    for (let i = 0; i < count; i++) {
      const turn = (i / count) * 2 * Math.PI;
      const taken = taker !== undefined && i / count < share;
      const theirs = foughtOver && (i % 2 === 0) === bright;
      const hex = taken ? colourOf(taker) : theirs ? THEIRS : colourOf(owner);
      const wide = taken || foughtOver ? THICK_M : THIN_M;
      const [dx, dz] = [Math.sin(turn) * radius, -Math.cos(turn) * radius];
      this.#rings.add(x + dx, z + dz, turn + Math.PI / 2, wide, DASH_M * 0.7, hex);
    }
  }
}
