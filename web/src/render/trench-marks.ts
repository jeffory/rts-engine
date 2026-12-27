/** Outlines of trenches, low walls and wire that are planned or being made. */

import * as THREE from "three";
import type { LinePreview } from "../input/line-tool.ts";
import { workOf } from "../line-works.ts";
import { stays } from "../sim/obstacle.ts";
import type { Section, Trench } from "../sim/trenches.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashShape, GroundMarks, ringShape } from "./ground-marks.ts";
import { MINE_RING_M } from "./mine-view.ts";

const CORNER_M = 0.75;
const PLANNED = 0xf0dca0;
const PREVIEW = 0xffe9a8;
const POINTED_AT = 0xffffff;
const BLOCKED = 0xe0452c;

export class TrenchMarks {
  readonly object = new THREE.Group();
  /** The two edges, so that the ground stays visible. */
  readonly #edges: GroundMarks;
  readonly #fill: GroundMarks;
  readonly #crosses: GroundMarks;
  /** Where mines are going to be, which are no line. */
  readonly #rings: GroundMarks;

  constructor(ground: TerrainField) {
    this.#edges = new GroundMarks(dashShape(), ground, 8192, 0.85);
    this.#fill = new GroundMarks(dashShape(), ground, 512, 0.32);
    this.#crosses = new GroundMarks(dashShape(), ground, 512, 0.95);
    this.#rings = new GroundMarks(ringShape(0.88, 1), ground, 512, 0.6);
    for (const marks of this.#all) this.object.add(marks.object);
  }

  get #all(): GroundMarks[] {
    return [this.#fill, this.#edges, this.#crosses, this.#rings];
  }

  /** `pointedAt` is the plan that a click would send the selected units to. */
  show(plans: readonly Trench[], pointedAt: number | undefined, preview: LinePreview): void {
    for (const marks of this.#all) marks.start();
    for (const plan of plans) {
      const { wide_m } = workOf(plan);
      const hex = plan.id === pointedAt ? POINTED_AT : PLANNED;
      for (const section of plan.sections) {
        if (!plan.mines) this.#outline(section, wide_m, hex);
        else if (section.state === "open")
          this.#rings.add(section.x, section.z, 0, MINE_RING_M, MINE_RING_M, hex);
        if (stays(section.obstacle)) this.#cross(section);
      }
    }
    const { wide_m } = preview.work;
    for (const section of preview.sure) {
      if (section.state === "open" && !section.obstacle) {
        this.#fill.add(section.x, section.z, section.heading, wide_m, 0.92, PREVIEW);
      }
    }
    // What the next click would add has only its edges.
    for (const section of [...preview.sure, ...preview.next]) {
      if (section.state === "blocked" || stays(section.obstacle)) this.#cross(section);
      else this.#outline(section, wide_m, PREVIEW);
    }
    for (const [x, z] of preview.corners) {
      this.#edges.add(x, z, Math.PI / 4, CORNER_M, CORNER_M, PREVIEW);
    }
    for (const marks of this.#all) marks.finish();
  }

  #outline({ x, z, heading, state }: Section, wide_m: number, hex: number): void {
    if (state !== "open") return;
    const [aside, down] = [Math.cos(heading), Math.sin(heading)];
    for (const side of [-wide_m / 2, wide_m / 2]) {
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
