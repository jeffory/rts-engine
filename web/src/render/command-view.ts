/** Shows what is selected and where it is going. */

import * as THREE from "three";
import type { March } from "../input/command-input.ts";
import { headingTo } from "../input/facing.ts";
import type { Selection } from "../input/selection.ts";
import type { Frame } from "../sim/interpolator.ts";
import type { UnitKind } from "../sim/module.ts";
import type { Route } from "../sim/routes.ts";
import { isInside, isPinned, isSuppressed, ownKindIn } from "../sim/snapshot.ts";
import type { Place } from "../sim/tactics.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashesAlong } from "./dashes.ts";
import { dashShape, GroundMarks, headShape, ringShape } from "./ground-marks.ts";
import { guardMarks } from "./guard-marks.ts";
import { PatrolMarks } from "./patrol-marks.ts";
import type { Rounds } from "./rounds.ts";
import { flag } from "./structure-view.ts";
import { TargetMarks } from "./target-marks.ts";
import type { WhereDrawn } from "./trench-places.ts";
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

/** The mark for a soldier's place, and for a vehicle's. */
const SOLDIER_M = 0.42;
const VEHICLE_M = 1.9;
/** How long the arrow of an order can be, and its head. */
const ARROW_M = [4, 22] as const;
const ARROW_HEAD_M = 1.7;
/** Length of the dashes round the post, with the gaps between them. */
const POST_DASH_M = 2.6;
const FLAG_SCALE = 2.6;
/** How long an order stays marked. */
export const PING_SECONDS = 0.55;
/** From its ring to the one round it, if they hurry. */
const HURRY_M = 0.8;
const DASH_GAP_M = 1.7;

interface Ping {
  x: number;
  z: number;
  age: number;
  attack: boolean;
  /** Each goes there as fast as it can. */
  hurry: boolean;
}

/** The bar on the edge that a gun would rest on, and the way it would point. */
const REST = 0xf2ead2;
const [REST_AHEAD_M, REST_WIDE_M, REST_THICK_M, REST_WAY_M] = [0.75, 1.3, 0.2, 1.5];

/** Colour of a place by how well it is protected, in percent. */
export function coverColour(protection: number): number {
  if (protection >= 45) return 0x8fd06a;
  return protection >= 15 ? 0xf0b040 : 0xe2583a;
}

export class CommandView {
  readonly object = new THREE.Group();
  /** Whom the units whose routes are shown are to attack. */
  readonly targets: TargetMarks;
  /** Whom they guard, and where they go back and forth. */
  readonly wards: Rounds;
  readonly patrols: PatrolMarks;
  readonly #rings: GroundMarks;
  readonly #dashes: GroundMarks;
  readonly #places: GroundMarks;
  readonly #pings: GroundMarks;
  readonly #cover: GroundMarks;
  readonly #coverRims: GroundMarks;
  readonly #rests: GroundMarks;
  readonly #post: GroundMarks;
  /** Which way those in the marked places would look. */
  readonly #ways: GroundMarks;
  readonly #shaft: GroundMarks;
  readonly #head: GroundMarks;
  /** Ours, and that of the enemy. */
  readonly #flags: readonly THREE.Mesh[];
  readonly #ground: TerrainField;
  readonly #kinds: () => readonly UnitKind[];
  /** The place to hold, or to take if the enemy has it. */
  post: { x: number; z: number; radius: number; ours: boolean } | undefined;
  /** Whether the enemy is taking it. */
  alarm = false;
  /** The order that is being drawn with the mouse. */
  march: March | undefined;
  #live: Ping[] = [];

  /** `solid` is the material of things with coloured corners. */
  constructor(ground: TerrainField, kinds: () => readonly UnitKind[], solid: THREE.Material) {
    this.#kinds = kinds;
    this.#ground = ground;
    this.#flags = TEAM_COLOURS.map((hex) => new THREE.Mesh(flag([0, 0, 0], hex), solid));
    for (const flag of this.#flags) {
      flag.scale.setScalar(FLAG_SCALE);
      flag.castShadow = true;
      this.object.add(flag);
    }
    this.targets = new TargetMarks(ground);
    this.wards = guardMarks(ground);
    this.patrols = new PatrolMarks(ground);
    this.#rings = new GroundMarks(ringShape(0.84, 1), ground, 1024, 0.9);
    this.#dashes = new GroundMarks(dashShape(), ground, 8192, 0.6);
    this.#places = new GroundMarks(ringShape(0.45, 1), ground, 1024, 0.7);
    this.#pings = new GroundMarks(ringShape(0.78, 1), ground, 32, 0.95);
    this.#cover = new GroundMarks(ringShape(0, 1), ground, 1024, 0.85);
    this.#coverRims = new GroundMarks(ringShape(0.8, 1), ground, 1024, 0.85);
    this.#rests = new GroundMarks(dashShape(), ground, 128, 0.95);
    this.#post = new GroundMarks(dashShape(), ground, 256, 0.75);
    this.#ways = new GroundMarks(headShape(), ground, 1024, 0.95);
    this.#shaft = new GroundMarks(dashShape(), ground, 64, 0.95);
    this.#head = new GroundMarks(headShape(), ground, 1, 0.95);
    for (const marks of [
      this.targets,
      this.wards,
      this.patrols,
      this.#post,
      this.#dashes,
      this.#places,
      this.#cover,
      this.#coverRims,
      this.#ways,
      this.#shaft,
      this.#head,
      this.#rests,
      this.#rings,
      this.#pings,
    ]) {
      this.object.add(marks.object);
    }
  }

  /**
   * Marks a point at once, before the simulation has seen the order. There is a
   * second ring round it if they are to `hurry`.
   */
  ping(x: number, z: number, attack = false, hurry = false): void {
    this.#live.push({ x, z, age: 0, attack, hurry });
  }

  /**
   * Where the selected soldiers would take up position. The better protected,
   * the greener and fuller the dot. With a `heading`, in radians, vehicles are
   * there as well and everyone shows which way they would look. A bar lies where
   * a gun would rest on an edge, with a line the way it would point.
   */
  showCover(places: readonly Place[], heading?: number): void {
    this.#cover.start();
    this.#coverRims.start();
    this.#ways.start();
    this.#rests.start();
    for (const { x, z, value, gun, rests } of places) {
      if (rests) this.#markRest(x, z, gun ?? 0);
      const vehicle = value < 0;
      if (vehicle && heading === undefined) continue;
      const hex = vehicle ? SELECTED : coverColour(value);
      const radius = vehicle ? VEHICLE_M : SOLDIER_M;
      // The side of a trench would hide whoever is to stand in it.
      const y = heading === undefined ? undefined : this.#ground.aboveTrench(x, z);
      this.#coverRims.add(x, z, 0, radius, radius, hex, y);
      const filled = SOLDIER_M * Math.sqrt(value / 100);
      if (value > 0) this.#cover.add(x, z, 0, filled, filled, hex, y);
      if (heading === undefined || rests) continue;
      const [size, ahead] = vehicle ? [1.5, VEHICLE_M + 1.1] : [0.62, SOLDIER_M + 0.62];
      const [dx, dz] = [Math.sin(heading) * ahead, -Math.cos(heading) * ahead];
      this.#ways.add(x + dx, z + dz, heading, size, size, hex, y);
    }
    this.#cover.finish();
    this.#coverRims.finish();
    this.#ways.finish();
    this.#rests.finish();
  }

  /** Places in the cover preview now. */
  get coverShown(): number {
    return this.#coverRims.object.count;
  }

  #markRest(x: number, z: number, way: number): void {
    const [sin, cos] = [Math.sin(way), Math.cos(way)];
    const mark = (far: number, wide: number, long: number) =>
      this.#rests.add(x + sin * far, z - cos * far, way, wide, long, REST);
    mark(REST_AHEAD_M, REST_WIDE_M, REST_THICK_M);
    mark(REST_AHEAD_M + REST_WAY_M / 2, REST_THICK_M, REST_WAY_M);
  }

  /** Places in it where a gun could be rested on an edge. */
  get restsShown(): number {
    return this.#rests.object.count / 2;
  }

  /** Order markers on show at this moment. */
  get live(): readonly Ping[] {
    return this.#live;
  }

  update(frame: Frame, selection: Selection, seconds: number, whereDrawn: WhereDrawn): void {
    const kinds = this.#kinds();
    this.#rings.start();
    for (let i = 0; i < frame.count; i++) {
      if (!selection.has(frame.unitIds[i] ?? -1)) continue;
      const kind = kinds[ownKindIn(frame.packed[i] ?? 0)];
      const radius = (kind?.radius_cm ?? 40) / 100 + 0.25;
      const packed = frame.packed[i] ?? 0;
      // The structure they are in is outlined instead.
      if (isInside(packed)) continue;
      const hex = isPinned(packed) ? PINNED : isSuppressed(packed) ? SUPPRESSED : SELECTED;
      const drawn = whereDrawn(frame.ids[i] ?? -1);
      const [x, z] = [drawn?.x ?? frame.x[i] ?? 0, drawn?.z ?? frame.z[i] ?? 0];
      this.#rings.add(x, z, 0, radius, radius, hex, drawn?.y);
    }
    this.#rings.finish();
    const radiusOf = (kind: number) => (kinds[kind]?.radius_cm ?? 40) / 100;
    this.targets.update(frame, radiusOf, seconds, ATTACK);
    this.wards.update(frame, radiusOf, seconds, SELECTED);

    this.#post.start();
    this.#flags.forEach((flag, team) => {
      flag.visible = this.post?.ours === (team === 0);
    });
    if (this.post) {
      const { x, z, radius } = this.post;
      for (const flag of this.#flags) flag.position.set(x, this.#ground.heightAt(x, z), z);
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
      const hex = ping.attack ? ATTACK : SELECTED;
      this.#pings.add(ping.x, ping.z, 0, radius, radius, hex);
      if (ping.hurry) {
        const outer = radius + HURRY_M;
        this.#pings.add(ping.x, ping.z, 0, outer, outer, hex);
      }
      ping.age += seconds;
    }
    this.#pings.finish();
    this.#point();
  }

  /** The arrow from where units are being sent to where they are to look. */
  #point(): void {
    this.#shaft.start();
    this.#head.start();
    if (this.march?.towards) {
      const { at, towards, aim } = this.march;
      const heading = headingTo(at, towards);
      const [dx, dz] = [Math.sin(heading), -Math.cos(heading)];
      const [least, most] = ARROW_M;
      const far = Math.hypot(towards.x - at.x, towards.z - at.z);
      const length = Math.min(most, Math.max(least, far));
      const hex = aim === "attack" ? ATTACK : SELECTED;
      this.#head.add(at.x + dx * length, at.z + dz * length, heading, 1.5, ARROW_HEAD_M, hex);
      for (let along = length - ARROW_HEAD_M - 0.3; along > 0.4; along -= 1.1) {
        this.#shaft.add(at.x + dx * along, at.z + dz * along, heading, 0.26, 0.8, hex);
      }
    }
    this.#shaft.finish();
    this.#head.finish();
  }

  /** `ownerOf` colours the routes by player. Without it all look the same. */
  showRoutes(routes: readonly Route[], ownerOf?: (unit: number) => number): void {
    const teamOf = (unit: number) => ownerOf && TEAM_MARKS[ownerOf(unit) % TEAM_MARKS.length];
    this.targets.mark(routes.flatMap(({ targets }) => targets));
    this.wards.mark(routes.flatMap(({ ward }) => ward ?? []));
    this.patrols.show(routes, ({ unit }) => teamOf(unit) ?? ROUTE);
    this.#dashes.start();
    this.#places.start();
    for (const { unit, points, places } of routes) {
      const team = teamOf(unit);
      for (const { x, z, heading } of dashesAlong(points, DASH_GAP_M)) {
        this.#dashes.add(x, z, heading, 0.11, 0.8, team ?? ROUTE);
      }
      for (const [x, z] of places) this.#places.add(x, z, 0, 0.28, 0.28, team ?? PLACE);
    }
    this.#dashes.finish();
    this.#places.finish();
  }
}
