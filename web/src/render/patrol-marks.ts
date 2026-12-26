/** Shows between which points units go back and forth. */

import * as THREE from "three";
import type { Route } from "../sim/routes.ts";
import type { TerrainField } from "../terrain/field.ts";
import { awayFrom, dashesAlong } from "./dashes.ts";
import { dashShape, GroundMarks, ringShape } from "./ground-marks.ts";

const DASH_GAP_M = 1.7;
/**
 * The way that they are on is drawn as for any order. It leads to the place of
 * one of them, which can be this far from the middle of all.
 */
const SAME_WAY_M = 5;
const STOP_M = 1.1;

export class PatrolMarks {
  readonly object = new THREE.Group();
  readonly #legs: GroundMarks;
  readonly #stops: GroundMarks;

  constructor(ground: TerrainField) {
    this.#legs = new GroundMarks(dashShape(), ground, 4096, 0.35);
    this.#stops = new GroundMarks(ringShape(0.74, 1), ground, 512, 0.8);
    this.object.add(this.#legs.object, this.#stops.object);
  }

  /** How many points of patrols are marked now. */
  get shown(): number {
    return this.#stops.object.count;
  }

  show(routes: readonly Route[], colourOf: (route: Route) => number): void {
    this.#legs.start();
    this.#stops.start();
    for (const route of routes) {
      const hex = colourOf(route);
      for (const { x, z, heading } of awayFrom(
        dashesAlong(route.stops, DASH_GAP_M),
        route.points,
        SAME_WAY_M,
      )) {
        this.#legs.add(x, z, heading, 0.11, 0.8, hex);
      }
      for (const [x, z] of route.stops) this.#stops.add(x, z, 0, STOP_M, STOP_M, hex);
    }
    this.#legs.finish();
    this.#stops.finish();
  }
}
