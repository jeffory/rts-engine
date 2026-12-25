/** Shows what is selected and where it is going. */

import * as THREE from "three";
import type { Selection } from "../input/selection.ts";
import type { Frame } from "../sim/interpolator.ts";
import type { UnitKind } from "../sim/module.ts";
import type { Route } from "../sim/routes.ts";
import { isInside, isPinned, isSuppressed, kindIn } from "../sim/snapshot.ts";
import type { Worth } from "../sim/tactics.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashShape, GroundMarks, ringShape } from "./ground-marks.ts";
import { flag } from "./structure-view.ts";
import { TEAM_COLOURS } from "./unit-view.ts";

const SELECTED = 0xf2ead2;
/** Rings of squads under heavy fire, and of those that are pinned down. */
const SUPPRESSED = 0xf0b040;
const PINNED = 0xe2583a;
const ATTACK = 0xe2583a;
const ROUTE = 0xe9d9a6;
const PLACE = 0xf2ead2;
/** By player, for marks and not for paint, which has to be darker. */
export const TEAM_MARKS = [0x7cc4dd, 0xe88a70] as const;

/** Length of the dashes round the post, with the gaps between them. */
const POST_DASH_M = 2.6;
const FLAG_SCALE = 2.6;
/** How long an order stays marked. */
export const PING_SECONDS = 0.55;
const DASH_GAP_M = 1.7;

interface Ping {
  x: number;
  z: number;
  age: number;
  attack: boolean;
}

/** Colour of a place by how well it is protected, in percent. */
export function coverColour(protection: number): number {
  if (protection >= 45) return 0x8fd06a;
  return protection >= 15 ? 0xf0b040 : 0xe2583a;
}

export class CommandView {
  readonly object = new THREE.Group();
  readonly #rings: GroundMarks;
  readonly #dashes: GroundMarks;
  readonly #places: GroundMarks;
  readonly #pings: GroundMarks;
  readonly #cover: GroundMarks;
  readonly #coverRims: GroundMarks;
  readonly #post: GroundMarks;
  readonly #flag: THREE.Mesh;
  readonly #ground: TerrainField;
  readonly #kinds: () => readonly UnitKind[];
  /** The place to hold, and whether the enemy is taking it. */
  post: { x: number; z: number; radius: number } | undefined;
  alarm = false;
  #live: Ping[] = [];

  /** `solid` is the material of things with coloured corners. */
  constructor(ground: TerrainField, kinds: () => readonly UnitKind[], solid: THREE.Material) {
    this.#kinds = kinds;
    this.#ground = ground;
    this.#flag = new THREE.Mesh(flag([0, 0, 0], TEAM_COLOURS[0]), solid);
    this.#flag.scale.setScalar(FLAG_SCALE);
    this.#flag.castShadow = true;
    this.object.add(this.#flag);
    this.#rings = new GroundMarks(ringShape(0.84, 1), ground, 1024, 0.9);
    this.#dashes = new GroundMarks(dashShape(), ground, 8192, 0.6);
    this.#places = new GroundMarks(ringShape(0.45, 1), ground, 1024, 0.7);
    this.#pings = new GroundMarks(ringShape(0.78, 1), ground, 32, 0.95);
    this.#cover = new GroundMarks(ringShape(0, 1), ground, 1024, 0.85);
    this.#coverRims = new GroundMarks(ringShape(0.8, 1), ground, 1024, 0.85);
    this.#post = new GroundMarks(dashShape(), ground, 256, 0.75);
    for (const marks of [
      this.#post,
      this.#dashes,
      this.#places,
      this.#cover,
      this.#coverRims,
      this.#rings,
      this.#pings,
    ]) {
      this.object.add(marks.object);
    }
  }

  /** Marks a point at once, before the simulation has seen the order. */
  ping(x: number, z: number, attack = false): void {
    this.#live.push({ x, z, age: 0, attack });
  }

  /**
   * Where the selected soldiers would take up position. The better protected,
   * the greener and fuller the dot.
   */
  showCover(places: readonly Worth[]): void {
    this.#cover.start();
    this.#coverRims.start();
    for (const { x, z, value } of places) {
      if (value < 0) continue;
      const hex = coverColour(value);
      this.#coverRims.add(x, z, 0, 0.42, 0.42, hex);
      const filled = 0.42 * Math.sqrt(value / 100);
      if (value > 0) this.#cover.add(x, z, 0, filled, filled, hex);
    }
    this.#cover.finish();
    this.#coverRims.finish();
  }

  /** Places in the cover preview now. */
  get coverShown(): number {
    return this.#coverRims.object.count;
  }

  /** Order markers on show at this moment. */
  get live(): readonly Ping[] {
    return this.#live;
  }

  update(frame: Frame, selection: Selection, seconds: number): void {
    const kinds = this.#kinds();
    this.#rings.start();
    for (let i = 0; i < frame.count; i++) {
      if (!selection.has(frame.unitIds[i] ?? -1)) continue;
      const kind = kinds[kindIn(frame.packed[i] ?? 0)];
      const radius = (kind?.radius_cm ?? 40) / 100 + 0.25;
      const packed = frame.packed[i] ?? 0;
      // The structure they are in is outlined instead.
      if (isInside(packed)) continue;
      const hex = isPinned(packed) ? PINNED : isSuppressed(packed) ? SUPPRESSED : SELECTED;
      this.#rings.add(frame.x[i] ?? 0, frame.z[i] ?? 0, 0, radius, radius, hex);
    }
    this.#rings.finish();

    this.#post.start();
    this.#flag.visible = this.post !== undefined;
    if (this.post) {
      const { x, z, radius } = this.post;
      this.#flag.position.set(x, this.#ground.heightAt(x, z), z);
      const count = Math.round((2 * Math.PI * radius) / POST_DASH_M);
      for (let i = 0; i < count; i++) {
        const turn = (i / count) * 2 * Math.PI;
        const [dx, dz] = [Math.sin(turn) * radius, -Math.cos(turn) * radius];
        const hex = this.alarm ? PINNED : ROUTE;
        this.#post.add(x + dx, z + dz, turn + Math.PI / 2, 0.22, POST_DASH_M * 0.6, hex);
      }
    }
    this.#post.finish();

    this.#pings.start();
    this.#live = this.#live.filter((ping) => ping.age < PING_SECONDS);
    for (const ping of this.#live) {
      const left = 1 - ping.age / PING_SECONDS;
      const radius = 0.4 + 1.5 * left ** 2;
      this.#pings.add(ping.x, ping.z, 0, radius, radius, ping.attack ? ATTACK : SELECTED);
      ping.age += seconds;
    }
    this.#pings.finish();
  }

  /** `ownerOf` colours the routes by player. Without it all look the same. */
  showRoutes(routes: readonly Route[], ownerOf?: (unit: number) => number): void {
    this.#dashes.start();
    this.#places.start();
    for (const { unit, points, places } of routes) {
      const team = ownerOf && TEAM_MARKS[ownerOf(unit) % TEAM_MARKS.length];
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
