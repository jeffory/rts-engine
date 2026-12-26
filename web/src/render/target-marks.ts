/** Shows whom units are to attack, with a gun sight on the ground round them, and from where. */

import * as THREE from "three";
import { headingTo } from "../input/facing.ts";
import type { Frame } from "../sim/interpolator.ts";
import type { Target } from "../sim/routes.ts";
import type { TerrainField } from "../terrain/field.ts";
import { GroundMarks, headShape } from "./ground-marks.ts";
import { type Figure, type Round, Rounds } from "./rounds.ts";

/** The ring has a gap on each side, with a line across it. */
const GAP_M = 1.5;
const LINE_M = 1.9;
/** In each quarter of the ring. */
const DASHES = 5;
const QUARTER = Math.PI / 2;

const SIGHT: Figure = {
  width: 0.18,
  // The structure is outlined instead.
  inside: false,
  draw(put, radius) {
    const gap = GAP_M / 2 / radius;
    const dash = (QUARTER - 2 * gap) / DASHES;
    for (let side = 0; side < 4; side++) {
      put(side * QUARTER, 0, LINE_M);
      for (let i = 0; i < DASHES; i++) {
        // A little longer than their share, so that the ring has no cracks.
        put(side * QUARTER + gap + (i + 0.5) * dash, QUARTER, dash * radius * 1.03);
      }
    }
  },
};

/** The arrowhead at the end of a route, which points at them. */
const HEAD_M = 1.5;

export class TargetMarks {
  readonly object = new THREE.Group();
  readonly #sights: Rounds;
  readonly #heads: GroundMarks;
  #targets: readonly Target[] = [];

  constructor(ground: TerrainField) {
    this.#sights = new Rounds(ground, SIGHT);
    this.#heads = new GroundMarks(headShape(), ground, 256, 0.95);
    this.object.add(this.#sights.object, this.#heads.object);
  }

  /** Whom to mark. There may be several entries for the same unit. */
  mark(targets: readonly Target[]): void {
    this.#targets = targets;
    this.#sights.mark(targets.map(({ unit }) => unit));
  }

  get units(): ReadonlySet<number> {
    return this.#sights.units;
  }

  /** What is on the ground at this moment, by unit. */
  get shown(): ReadonlyMap<number, Readonly<Round>> {
    return this.#sights.shown;
  }

  update(frame: Frame, radiusOf: (kind: number) => number, seconds: number, hex: number): void {
    this.#sights.update(frame, radiusOf, seconds, hex);
    this.#heads.start();
    for (const { unit, from } of this.#targets) {
      const sight = this.shown.get(unit);
      if (!sight || !from) continue;
      const [x, z] = from;
      const heading = headingTo({ x, z }, sight);
      const ahead = HEAD_M / 2;
      const [dx, dz] = [Math.sin(heading) * ahead, -Math.cos(heading) * ahead];
      this.#heads.add(x + dx, z + dz, heading, HEAD_M, HEAD_M, hex);
    }
    this.#heads.finish();
  }
}
