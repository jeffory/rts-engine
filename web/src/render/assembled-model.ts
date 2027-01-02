/**
 * Buildings that are put together from parts which were made for each of them,
 * in contrast to those of the swarm that are made from a few bones and pods.
 * `assembled-kinds.ts` lists them, and here they are put together and moved.
 */

import * as THREE from "three";
import { type AssembledKind, DESIGNS } from "./assembled-kinds.ts";
import type { Plan, Stage } from "./building-life.ts";
import { about, Joined, write } from "./building-mesh.ts";
import type { Work } from "./building-work.ts";
import { EarthSkirt, lieAlong, type Swelling } from "./earth-skirt.ts";
import type { Fall, Member, Ride, Run } from "./guild-kit.ts";
import type { Point } from "./guild-shapes.ts";
import { NUMBERS_PER_BONE, step } from "./joints.ts";
import { shapeOf } from "./mesh-cut.ts";
import type { Ground, Landing, Lie, MovingModel, Shapes, Spot } from "./moving-model.ts";

export type { AssembledKind } from "./assembled-kinds.ts";
export const isAssembled = (name: string): name is AssembledKind => name in DESIGNS;

/** How long it takes to bring a part and bolt it on. */
const SPROUT_SECONDS = 2.4;
const RUIN_SECONDS = 4.2;
/** The highest ground may come so near to the top of the slab. */
const SLAB_TOP_M = 0.3;
const CLEAR_M = 0.06;
const ORIGIN: Spot = { x: 0, z: 0, heading: 0 };

interface Part extends Member {
  bone: number;
  /** The bone of what stays when the rest breaks off. */
  stays: number | undefined;
  /** The part that carries it, and the place in the list of the one that it falls with. */
  carrier: Part | undefined;
  along: number | undefined;
  now: THREE.Matrix4;
}

/** What of the work in a building moves its parts. */
type Running = Pick<Work, "seconds" | "worked" | "turned" | "lift" | "facing">;

export class AssembledModel implements MovingModel {
  readonly geometry: THREE.BufferGeometry;
  readonly bones: number;
  readonly places: number;
  readonly rim: number;
  readonly plan: Plan;
  readonly lands: readonly Landing[];
  readonly earth?: EarthSkirt;
  /** For tests as well. */
  readonly parts: readonly Part[];
  readonly #half: readonly [number, number];
  readonly #swells: Swelling | undefined;

  constructor(kind: AssembledKind, shapes: Shapes) {
    const { footprint, members, lands, cool = 0, swells } = DESIGNS[kind];
    const [wide, deep] = footprint;
    this.lands = lands;
    this.#half = [wide / 2, deep / 2];
    this.#swells = swells;
    if (swells) this.earth = new EarthSkirt(swells);
    this.rim = swells?.rim ?? Math.hypot(wide, deep) / 2;
    const mesh = new Joined();
    const place = new THREE.Matrix4();
    const known = new Map<string, Part>();
    let bones = 0;
    for (const member of members(shapes)) {
      const { name, on, plain = [], painted = [], stump, falls } = member;
      const carrier = on === undefined ? undefined : known.get(on);
      if (on !== undefined && !carrier) throw new Error(`${name} comes before ${on}`);
      const bone = bones++;
      // Dust and grime come up from the ground.
      const light = (_: number, y: number) => (swells ? 1 : dusty(y));
      const look = { paint: () => 0, light, cool };
      if (plain.length > 0) mesh.add(shapeOf(plain), place, bone, look);
      for (const { corners, ends, fades = () => 1 } of painted) {
        mesh.add(shapeOf(corners), place, bone, { ...look, paint: fades, ...(ends && { ends }) });
      }
      const stays = stump && stump.length > 0 ? bones++ : undefined;
      if (stump && stays !== undefined) mesh.add(shapeOf(stump), place, stays, look);
      const along = falls?.along === undefined ? undefined : [...known.keys()].indexOf(falls.along);
      if (along === -1) throw new Error(`${name} comes before ${falls?.along}`);
      known.set(name, { ...member, bone, stays, carrier, along, now: new THREE.Matrix4() });
    }
    this.parts = [...known.values()];
    this.bones = bones;
    this.places = bones + Math.ceil(bones / NUMBERS_PER_BONE);
    this.geometry = mesh.finish();
    const parts = this.parts.map(({ starts, falls }) => {
      const { holds, seconds } = falls ?? {};
      return {
        starts,
        ...(holds === undefined ? {} : { holds }),
        ...(seconds === undefined ? {} : { falls: seconds }),
      };
    });
    this.plan = { parts, sprout_s: SPROUT_SECONDS, apart_s: 0.07, ruin_s: RUIN_SECONDS };
  }

  pose(out: Float32Array, { grown, ruined, sprout, down }: Stage, work: Running, at = 0): void {
    const light = (bone: number, much: number) => {
      out[at + this.bones * NUMBERS_PER_BONE + bone] = much;
    };
    this.parts.forEach((part, i) => {
      const { bone, stays, carrier, along, now, arrives, falls, starts, lasts } = part;
      const grows = lasts ? Math.min(1, Math.max(0, (grown - starts) / lasts)) : 1;
      const held = along === undefined ? 1 : (sprout[along] ?? 1);
      const much = Math.min(grows, held, sprout[i] ?? 1);
      const fallen = Math.max(down[i] ?? 0, along === undefined ? 0 : (down[along] ?? 0));
      // It is lifted into its place, and comes to rest there without a jolt.
      const t = step(0, 1, much);
      const size = Math.min(1, much / 0.15);
      turnBy(arrives.turn, 1 - t);
      const first = arrives.grows ?? ONE;
      scale.set(
        size * (first[0] + (1 - first[0]) * t),
        size * (first[1] + (1 - first[1]) * t),
        size * (first[2] + (1 - first[2]) * t),
      );
      about(now, point(pivot, arrives.about), turn, scale, scaled(move, arrives.from, 1 - t));
      if (stays !== undefined) {
        // It leans once there is nothing that holds it.
        turnBy(part.leans, ruined);
        about(after, pivot, turn, scale.set(1, 1, 1), move.set(0, -0.15 * ruined, 0));
        after.multiply(now);
        if (carrier) after.premultiply(carrier.now);
        write(out, at + stays * NUMBERS_PER_BONE, after);
        light(stays, 1 - 0.5 * ruined);
      }
      if (part.runs) {
        now.multiply(running(after, part.runs, work, (1 - fallen) * (1 - ruined)));
      }
      if (falls && fallen > 0) now.premultiply(falling(after, falls, fallen));
      if (carrier) now.premultiply(carrier.now);
      write(out, at + bone * NUMBERS_PER_BONE, now);
      light(bone, (1 - 0.25 * fallen) * (1 - 0.42 * ruined));
    });
  }

  /** Its slab is level, and covers the highest of the ground. What has grown there leans with it. */
  lieOn(ground: Ground, spot = ORIGIN): Lie {
    if (this.#swells) return lieAlong(this.rim, ground, spot);
    const [sin, cos] = [Math.sin(spot.heading), Math.cos(spot.heading)];
    const [w, d] = this.#half;
    let [sum, count, most] = [0, 0, Number.NEGATIVE_INFINITY];
    for (let i = -4; i <= 4; i++) {
      for (let k = -4; k <= 4; k++) {
        const [x, z] = [(i / 4) * w, (k / 4) * d];
        const high = ground(spot.x + cos * x - sin * z, spot.z + sin * x + cos * z);
        [sum, count, most] = [sum + high, count + 1, Math.max(most, high)];
      }
    }
    return { high: Math.max(sum / count, most + CLEAR_M - SLAB_TOP_M), x: 0, z: 0 };
  }
}

const dusty = (y: number): number => 0.76 + 0.12 * step(0.3, 2.6, y);

const ONE: Point = [1, 1, 1];
const [matrix, after] = [new THREE.Matrix4(), new THREE.Matrix4()];
const turn = new THREE.Quaternion();
const [scale, move, pivot, axis] = [
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
];

const point = (out: THREE.Vector3, [x, y, z]: Point) => out.set(x, y, z);
const scaled = (out: THREE.Vector3, by: Point | undefined, much: number) =>
  by ? point(out, by).multiplyScalar(much) : out.set(0, 0, 0);

/** Sets `turn` to a share of it. Each is an axis that is as long as the angle in degrees. */
function turnBy(by: Point | undefined, much: number): void {
  turn.identity();
  if (!by) return;
  const degrees = point(axis, by).length();
  if (degrees > 0)
    turn.setFromAxisAngle(axis.divideScalar(degrees), (degrees * much * Math.PI) / 180);
}

function falling(out: THREE.Matrix4, falls: Fall, fallen: number): THREE.Matrix4 {
  // Slowly at first, like anything tall, and a little up again when it lands.
  const lands = 0.86;
  const t = fallen < lands ? (fallen / lands) ** (falls.slow ?? 2) : 1;
  const bounce = fallen < lands ? 0 : Math.sin(((fallen - lands) / (1 - lands)) * Math.PI);
  turnBy(falls.turn, t - 0.02 * bounce);
  const flat = falls.flat ?? ONE;
  scale.set(1 + (flat[0] - 1) * t, 1 + (flat[1] - 1) * t, 1 + (flat[2] - 1) * t);
  // Things drop later than they tip over.
  scaled(move, falls.drop, (falls.late ?? 1) === 1 ? t : t ** (falls.late ?? 1));
  return about(out, point(pivot, falls.about), turn, scale, move);
}

function running(
  out: THREE.Matrix4,
  runs: Run,
  { seconds, worked, turned, lift, facing }: Running,
  awake: number,
): THREE.Matrix4 {
  const { by } = runs;
  const degrees = (facing * 180) / Math.PI;
  const clock = { seconds, worked, turned, lift: lift - 1, facing: degrees }[by];
  scale.set(1, 1, 1);
  move.set(0, 0, 0);
  turn.identity();
  if (runs.rides) {
    riding(move, runs.rides, clock);
    return out.makeTranslation(move);
  }
  if (runs.spins) {
    turnBy(runs.spins, clock);
    return about(out, point(pivot, runs.about ?? [0, 0, 0]), turn, scale, move);
  }
  if (runs.sways) {
    turnBy(runs.sways, awake * Math.sin(clock * (runs.pace ?? 1) + (runs.beat ?? 0)));
    return about(out, point(pivot, runs.about ?? [0, 0, 0]), turn, scale, move);
  }
  if (runs.stretches) {
    scale.lerp(point(axis, runs.stretches), -clock);
    return about(out, point(pivot, runs.about ?? [0, 0, 0]), turn, scale, move);
  }
  const much = by === "lift" ? clock : Math.sin(clock * (runs.pace ?? 1)) * (clock > 0 ? 1 : 0);
  return out.copy(matrix.makeTranslation(scaled(move, runs.goes, much)));
}

/** How far it is from the first stop. */
function riding(out: THREE.Vector3, { stops, lasts, ahead }: Ride, clock: number): void {
  const when = (clock / lasts + ahead) % 1;
  const next = Math.max(
    1,
    stops.findIndex(([at]) => at > when),
  );
  const [[from, a], [to, b]] = [stops[next - 1] ?? NOWHERE, stops[next] ?? NOWHERE];
  const [first] = [stops[0] ?? NOWHERE];
  point(out, a).lerp(point(axis, b), (when - from) / (to - from));
  out.sub(point(axis, first[1]));
}
const NOWHERE = [0, [0, 0, 0]] as const;
