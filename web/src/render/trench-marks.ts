/** Outlines of trenches that are planned or being dug. */

import * as THREE from "three";
import type { Section } from "../sim/trenches.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashShape, GroundMarks } from "./ground-marks.ts";

const WIDTH_M = 2.2;
const PLANNED = 0xf0dca0;
const PREVIEW = 0xffe9a8;
const BLOCKED = 0xe0452c;

export class TrenchMarks {
  readonly object = new THREE.Group();
  /** The two edges of the trench, so that the ground stays visible. */
  readonly #edges: GroundMarks;
  readonly #fill: GroundMarks;
  readonly #crosses: GroundMarks;

  constructor(ground: TerrainField) {
    this.#edges = new GroundMarks(dashShape(), ground, 8192, 0.85);
    this.#fill = new GroundMarks(dashShape(), ground, 512, 0.32);
    this.#crosses = new GroundMarks(dashShape(), ground, 512, 0.95);
    this.object.add(this.#fill.object, this.#edges.object, this.#crosses.object);
  }

  show(plans: readonly Section[], preview: readonly Section[]): void {
    for (const marks of [this.#edges, this.#fill, this.#crosses]) marks.start();
    for (const section of plans) this.#outline(section, PLANNED);
    for (const section of preview) {
      if (section.state === "blocked") this.#cross(section);
      else if (section.state === "open") {
        this.#fill.add(section.x, section.z, section.heading, WIDTH_M, 0.92, PREVIEW);
        this.#outline(section, PREVIEW);
      }
    }
    for (const marks of [this.#edges, this.#fill, this.#crosses]) marks.finish();
  }

  #outline({ x, z, heading, state }: Section, hex: number): void {
    if (state !== "open") return;
    const [aside, down] = [Math.cos(heading), Math.sin(heading)];
    for (const side of [-WIDTH_M / 2, WIDTH_M / 2]) {
      this.#edges.add(x + aside * side, z + down * side, heading, 0.12, 0.7, hex);
    }
  }

  /** A cross as well as a colour, for those who cannot tell red from yellow. */
  #cross({ x, z, heading }: Section): void {
    for (const turn of [-Math.PI / 4, Math.PI / 4]) {
      this.#crosses.add(x, z, heading + turn, 0.16, 1.1, BLOCKED);
    }
  }
}
