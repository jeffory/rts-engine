/** Marks for the developer overlays about cover, places, aim and fear. */

import * as THREE from "three";
import type { Frame } from "../sim/interpolator.ts";
import { suppressionIn } from "../sim/snapshot.ts";
import type { LineOfFire, Worth } from "../sim/tactics.ts";
import type { TerrainField } from "../terrain/field.ts";
import { coverColour } from "./command-view.ts";
import { dashShape, GroundMarks, ringShape } from "./ground-marks.ts";

const TEAMS = [0x7cc4dd, 0xe88a70] as const;
const DASH_M = 2;
const GAP_M = 3;

export class OverlayView {
  readonly object = new THREE.Group();
  readonly #cover: GroundMarks;
  readonly #claims: GroundMarks;
  readonly #lines: GroundMarks;
  readonly #fear: GroundMarks;

  constructor(ground: TerrainField) {
    this.#cover = new GroundMarks(dashShape(), ground, 4096, 0.45);
    this.#claims = new GroundMarks(ringShape(0.6, 1), ground, 1024, 0.9);
    this.#lines = new GroundMarks(dashShape(), ground, 8192, 0.7);
    this.#fear = new GroundMarks(ringShape(0, 1), ground, 1024, 0.4);
    for (const marks of [this.#cover, this.#fear, this.#claims, this.#lines]) {
      this.object.add(marks.object);
    }
  }

  showCover(cells: readonly Worth[]): void {
    this.#cover.start();
    for (const { x, z, value } of cells) {
      if (value > 0) this.#cover.add(x, z, 0, 0.9, 0.9, coverColour(value));
    }
    this.#cover.finish();
  }

  showClaims(places: readonly Worth[]): void {
    this.#claims.start();
    for (const { x, z, value } of places) {
      this.#claims.add(x, z, 0, 0.35, 0.35, TEAMS[value % TEAMS.length] ?? 0);
    }
    this.#claims.finish();
  }

  /** Coloured by how well the target is protected. */
  showLines(lines: readonly LineOfFire[]): void {
    this.#lines.start();
    for (const { from, to, protection } of lines) {
      const [dx, dz] = [to[0] - from[0], to[1] - from[1]];
      const length = Math.hypot(dx, dz);
      for (let at = 1; at < length; at += GAP_M) {
        const [x, z] = [from[0] + (dx / length) * at, from[1] + (dz / length) * at];
        this.#lines.add(x, z, Math.atan2(dx, -dz), 0.08, DASH_M, coverColour(protection));
      }
    }
    this.#lines.finish();
  }

  /** Discs that grow with how frightened somebody is. */
  showFear(frame: Frame | undefined): void {
    this.#fear.start();
    for (let i = 0; i < (frame?.count ?? 0); i++) {
      const fear = suppressionIn(frame?.state[i] ?? 0) / 100;
      const size = 0.3 + 0.9 * fear;
      const hex = fear >= 0.8 ? 0xe2583a : 0xf0b040;
      if (fear > 0) this.#fear.add(frame?.x[i] ?? 0, frame?.z[i] ?? 0, 0, size, size, hex);
    }
    this.#fear.finish();
  }
}
