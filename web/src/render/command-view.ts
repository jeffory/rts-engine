/** Shows what is selected and where it is going. */

import * as THREE from "three";
import type { Selection } from "../input/selection.ts";
import type { Frame } from "../sim/interpolator.ts";
import type { UnitKind } from "../sim/module.ts";
import type { Route } from "../sim/routes.ts";
import { kindIn } from "../sim/snapshot.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashShape, GroundMarks, ringShape } from "./ground-marks.ts";

const SELECTED = 0xf2ead2;
const ROUTE = 0xe9d9a6;
const PLACE = 0xf2ead2;
/** Colours of the debug overlay, by player. */
const TEAMS = [0x7cc4dd, 0xe88a70] as const;

const PING_SECONDS = 0.55;
const DASH_GAP_M = 1.7;

interface Ping {
  x: number;
  z: number;
  age: number;
}

export class CommandView {
  readonly object = new THREE.Group();
  readonly #rings: GroundMarks;
  readonly #dashes: GroundMarks;
  readonly #places: GroundMarks;
  readonly #pings: GroundMarks;
  readonly #kinds: () => readonly UnitKind[];
  #live: Ping[] = [];

  constructor(ground: TerrainField, kinds: () => readonly UnitKind[]) {
    this.#kinds = kinds;
    this.#rings = new GroundMarks(ringShape(0.84, 1), ground, 1024, 0.9);
    this.#dashes = new GroundMarks(dashShape(), ground, 8192, 0.6);
    this.#places = new GroundMarks(ringShape(0.45, 1), ground, 1024, 0.7);
    this.#pings = new GroundMarks(ringShape(0.78, 1), ground, 32, 0.95);
    for (const marks of [this.#dashes, this.#places, this.#rings, this.#pings]) {
      this.object.add(marks.object);
    }
  }

  /** Marks a point at once, before the simulation has seen the order. */
  ping(x: number, z: number): void {
    this.#live.push({ x, z, age: 0 });
  }

  get pings(): number {
    return this.#live.length;
  }

  update(frame: Frame, selection: Selection, seconds: number): void {
    const kinds = this.#kinds();
    this.#rings.start();
    for (let i = 0; i < frame.count; i++) {
      if (!selection.has(frame.unitIds[i] ?? -1)) continue;
      const kind = kinds[kindIn(frame.packed[i] ?? 0)];
      const radius = (kind?.radius_cm ?? 40) / 100 + 0.25;
      this.#rings.add(frame.x[i] ?? 0, frame.z[i] ?? 0, 0, radius, radius, SELECTED);
    }
    this.#rings.finish();

    this.#pings.start();
    this.#live = this.#live.filter((ping) => ping.age < PING_SECONDS);
    for (const ping of this.#live) {
      const left = 1 - ping.age / PING_SECONDS;
      const radius = 0.4 + 1.5 * left ** 2;
      this.#pings.add(ping.x, ping.z, 0, radius, radius, SELECTED);
      ping.age += seconds;
    }
    this.#pings.finish();
  }

  /** `ownerOf` colours the routes by player. Without it all look the same. */
  showRoutes(routes: readonly Route[], ownerOf?: (unit: number) => number): void {
    this.#dashes.start();
    this.#places.start();
    for (const { unit, points, places } of routes) {
      const team = ownerOf && TEAMS[ownerOf(unit) % TEAMS.length];
      this.#dash(points, team ?? ROUTE);
      for (const [x, z] of places) this.#places.add(x, z, 0, 0.28, 0.28, team ?? PLACE);
    }
    this.#dashes.finish();
    this.#places.finish();
  }

  /** Dashes at even distances, measured back from the end so they stay put. */
  #dash(points: readonly [number, number][], hex: number): void {
    let next = DASH_GAP_M;
    for (let i = points.length - 1; i > 0; i--) {
      const [[toX, toZ], [x, z]] = [points[i] ?? [0, 0], points[i - 1] ?? [0, 0]];
      const [dx, dz] = [toX - x, toZ - z];
      const length = Math.hypot(dx, dz);
      const heading = Math.atan2(dx, -dz);
      for (; next < length; next += DASH_GAP_M) {
        const back = next / length;
        this.#dashes.add(toX - dx * back, toZ - dz * back, heading, 0.11, 0.8, hex);
      }
      next -= length;
    }
  }
}
