/** Everything to be seen of smoke that blocks the view. */

import type * as THREE from "three";
import type { Frame } from "../sim/interpolator.ts";
import type { UnitKind } from "../sim/module.ts";
import type { Cloud } from "../sim/smoke.ts";
import { kindIn } from "../sim/snapshot.ts";
import type { Area, TerrainField } from "../terrain/field.ts";
import { SmokeBank } from "./smoke/bank.ts";
import { Clouds, type Drawn } from "./smoke/clouds.ts";
import type { SmokeField } from "./smoke/field.ts";
import { Level } from "./smoke/level.ts";
import { LID_M } from "./smoke/march.ts";

/** Whoever is closer to the edge than this has some in front of them. */
const NEAR_M = 1.5;
/** The ground is looked at this often on the way across a cloud. */
const LOOKS_M = 2;

export class SmokeView {
  readonly object: THREE.Group;
  readonly #field: SmokeField;
  readonly #bank: SmokeBank;
  readonly #clouds = new Clouds();
  readonly #level = new Level();
  readonly #ground: TerrainField;
  readonly #kinds: () => readonly UnitKind[];

  constructor(field: SmokeField, ground: TerrainField, kinds: () => readonly UnitKind[]) {
    [this.#field, this.#ground, this.#kinds] = [field, ground, kinds];
    this.#bank = new SmokeBank(field);
    this.object = this.#bank.object;
  }

  /** Resolves once it looks as it should. */
  get ready(): Promise<void> {
    return this.#bank.ready;
  }

  /** What is drawn now, also on the map in the corner. */
  get clouds(): Iterable<Drawn> {
    return this.#clouds.drawn;
  }

  /** For a new battle. */
  setMap(size: number): void {
    this.#clouds.clear();
    this.#field.setMap(size);
  }

  /** Takes note of ground that has changed. */
  changed(areas: readonly Area[]): void {
    this.#level.changed(this.#ground, areas);
    this.#field.uniforms.smokeGround.value = this.#level.texture;
  }

  /** Takes what the simulation says about some tick. */
  told(clouds: readonly Cloud[], tick: number): void {
    this.#clouds.told(clouds, tick);
  }

  /** `seconds` of the battle go by. */
  update(frame: Frame, seconds: number, lens: THREE.PerspectiveCamera): void {
    this.#clouds.advance(seconds);
    this.#level.advance(this.#ground);
    const how = this.#field.uniforms.smokeHow.value;
    how.y = this.#clouds.size > 0 ? 1 : 0;
    how.z = (how.z + seconds) % 3600;
    how.w = Number.NEGATIVE_INFINITY;
    this.#field.start();
    this.#bank.start();
    const levelAt = (x: number, z: number) => this.#level.at(x, z);
    for (const cloud of this.#clouds.drawn) {
      this.#field.addCloud(cloud);
      const reach = Math.max(cloud.radius, cloud.wisps > 0 ? cloud.wide + 2 : 0);
      const [low, high] = this.#heights(cloud, reach + 2);
      how.w = Math.max(how.w, high + LID_M);
      this.#bank.add(lens, cloud, reach, low, high, levelAt);
    }
    this.#bank.finish();
    if (how.y > 0) this.#open(frame);
  }

  /** Before anything else is drawn. */
  draw(renderer: THREE.WebGLRenderer, lens: THREE.PerspectiveCamera): void {
    this.#field.draw(renderer);
    this.#bank.draw(renderer, lens);
  }

  /** Whoever is seen shows through the smoke above them. */
  #open(frame: Frame): void {
    const kinds = this.#kinds();
    for (let i = 0; i < frame.count; i++) {
      const [x, z] = [frame.x[i] ?? 0, frame.z[i] ?? 0];
      if (!this.#clouds.near(x, z, NEAR_M)) continue;
      const radius = (kinds[kindIn(frame.packed[i] ?? 0)]?.radius_cm ?? 0) / 100;
      this.#field.addPerson(x, z, 2 + 0.9 * radius);
    }
  }

  /** The lowest and the highest ground below a cloud. */
  #heights({ x, z }: Drawn, reach: number): [low: number, high: number] {
    let [low, high] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (let dz = -reach; dz <= reach; dz += LOOKS_M) {
      for (let dx = -reach; dx <= reach; dx += LOOKS_M) {
        const height = this.#level.at(x + dx, z + dz);
        [low, high] = [Math.min(low, height), Math.max(high, height)];
      }
    }
    return [low, high];
  }

  /** What the graphics card has for a place. For tests. */
  read(renderer: THREE.WebGLRenderer, x: number, z: number): [number, number, number] {
    return this.#field.read(renderer, x, z);
  }
}
