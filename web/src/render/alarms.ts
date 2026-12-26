/**
 * Shows on the ground roughly where shots come from, when nobody sees who fires
 * them: an arc on that side of the unit, with an arrowhead that comes from there.
 */

import * as THREE from "three";
import type { Frame } from "../sim/interpolator.ts";
import type { BattleEvent } from "../sim/snapshot.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashShape, GroundMarks, headShape } from "./ground-marks.ts";

const HEX = 0xff7146;
const SHOWN_SECONDS = 2.6;
/** The head comes in from this far away, in this time, to be noticed. */
const JUMP_M = 5;
const JUMP_SECONDS = 0.22;
/** Between whoever is furthest out and the arc, which is never closer than this. */
const ROOM_M = 1.8;
const LEAST_M = 4.5;
const MOST_M = 9;
/** Whoever is told is within an eighth of the circle, so no less than that is marked. */
const ARC = Math.PI / 3.2;
const DASHES = 7;
const HEAD_M = 2;

export interface Alarm {
  unit: number;
  /** Where the shots come from, in radians clockwise from north. */
  heading: number;
  x: number;
  z: number;
  age: number;
}

export class Alarms {
  readonly object = new THREE.Group();
  readonly #ground: TerrainField;
  readonly #arcs: GroundMarks;
  readonly #heads: GroundMarks;
  #live: Alarm[] = [];

  constructor(ground: TerrainField) {
    this.#ground = ground;
    this.#arcs = new GroundMarks(dashShape(), ground, 512, 0.95);
    this.#heads = new GroundMarks(headShape(), ground, 64, 0.95);
    this.object.add(this.#arcs.object, this.#heads.object);
    // Not below the smoke of the shots.
    for (const marks of this.object.children) marks.renderOrder = 5;
  }

  /** What is marked now, for tests. */
  get live(): readonly Readonly<Alarm>[] {
    return this.#live;
  }

  clear(): void {
    this.#live = [];
  }

  update(frame: Frame, events: readonly BattleEvent[], seconds: number): void {
    for (const event of events) {
      if (event.type !== "alarm") continue;
      const { unit, heading, x, z } = event;
      const known = this.#live.find((one) => one.unit === unit && one.heading === heading);
      if (known) known.age = Math.min(known.age, JUMP_SECONDS);
      else this.#live.push({ unit, heading, x, z, age: 0 });
    }
    this.#arcs.start();
    this.#heads.start();
    for (const alarm of this.#live) {
      alarm.age += seconds;
      this.#draw(alarm, spreadOf(alarm, frame));
    }
    this.#live = this.#live.filter(({ age }) => age < SHOWN_SECONDS);
    this.#arcs.finish();
    this.#heads.finish();
  }

  #draw({ x, z, heading, age }: Alarm, spread: number): void {
    const radius = Math.min(MOST_M, Math.max(LEAST_M, spread + ROOM_M));
    // They get thinner until they are gone.
    const wide = Math.min(1, 2.2 * (1 - age / SHOWN_SECONDS));
    const step = ARC / DASHES;
    const put = (marks: GroundMarks, turn: number, away: number, along: number, size: number[]) => {
      const at = heading + turn;
      const [atX, atZ] = [x + Math.sin(at) * away, z - Math.cos(at) * away];
      const y = this.#ground.bridged(atX, atZ);
      const lies = y > this.#ground.heightAt(atX, atZ) + 0.3 ? y : undefined;
      marks.add(atX, atZ, at + along, size[0] ?? 0, size[1] ?? 0, HEX, lies);
    };
    for (let n = 0; n < DASHES; n++) {
      const turn = (n - (DASHES - 1) / 2) * step;
      put(this.#arcs, turn, radius, Math.PI / 2, [0.42 * wide, radius * step * 1.05]);
    }
    const jump = JUMP_M * Math.max(0, 1 - age / JUMP_SECONDS);
    const away = radius + HEAD_M * 0.9 + jump;
    put(this.#heads, 0, away, Math.PI, [HEAD_M * wide, HEAD_M * wide]);
  }
}

/** Moves an alarm to the middle of its unit. Returns how far that reaches from there. */
function spreadOf(alarm: Alarm, frame: Frame): number {
  let [x, z, count] = [0, 0, 0];
  for (let i = 0; i < frame.count; i++) {
    if (frame.unitIds[i] !== alarm.unit) continue;
    x += frame.x[i] ?? 0;
    z += frame.z[i] ?? 0;
    count++;
  }
  // The last of them may have fallen to that very shot.
  if (count === 0) return 0;
  [alarm.x, alarm.z] = [x / count, z / count];
  let most = 0;
  for (let i = 0; i < frame.count; i++) {
    if (frame.unitIds[i] !== alarm.unit) continue;
    most = Math.max(most, Math.hypot((frame.x[i] ?? 0) - alarm.x, (frame.z[i] ?? 0) - alarm.z));
  }
  return most;
}
