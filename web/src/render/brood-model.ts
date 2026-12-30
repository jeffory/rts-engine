/**
 * Puts the buildings of the swarm together from their parts, and says where each
 * part is while they grow, break and fall down. What they consist of is in
 * `brood-parts.ts`. The front is towards -z.
 */

import * as THREE from "three";
import { hash } from "../terrain/noise.ts";
import { broken } from "./brood-break.ts";
import {
  type BroodKind,
  bubble,
  filling,
  LAYOUTS,
  type Layout,
  type Piece,
  rubble,
  shapeFor,
  vary,
} from "./brood-parts.ts";
import type { Plan, Stage } from "./building-life.ts";
import { about, Joined, type Look, write } from "./building-mesh.ts";
import type { Work } from "./building-work.ts";
import { NUMBERS_PER_BONE, step } from "./joints.ts";
import type { Ground, Lie, MovingModel, Shapes, Spot } from "./moving-model.ts";
import { Relief } from "./relief.ts";

export type { BroodKind } from "./brood-parts.ts";
export const isBrood = (name: string): name is BroodKind => name in LAYOUTS;

/** The middle of the bed is a bowl. On uneven ground earth would lie in it. */
const BOWL = { within: 3.6, high: 1.86, filled: 0.7 };
/** The pit of the mound: how far it reaches, and from where to where it gets black. */
const PIT = { within: 2.8, black: 2.75, light: 3.7 };
/** Whoever owns it shows on the tips of ribs and on the caps of pods, from here up to there. */
const PAINTED: Partial<Record<Piece["shape"], readonly [number, number]>> = {
  rib: [8, 9.8],
  open_pod: [2.36, 2.52],
  bow: [4.75, 4.95],
  tusk: [4.05, 4.25],
};
/** How rough the edge is where it breaks, and how deep one looks into it, if not as in a rib. */
const THIN = { jagged: 0.22, hollow: 0.35 };
/** Earth from below is lighter than that of the mound, and not as red. */
const DRY = 1.25;
/** A rib that stands in the dark is as light as it gets from this height on. */
const LIT_FROM_M = 2.6;
/** The bed came out too dark. The teeth around it are of bone. */
const BED = { light: 1.35, teeth: 2.1, from: 1.9, to: 2.02 };

/** What can fall down on its own. */
export interface Part {
  /** The one that stays where it is, and what comes off it. */
  bones: readonly number[];
  root: THREE.Vector3;
  up: THREE.Vector3;
  /** How far it reaches along `up`. */
  long: number;
  /** When it begins to grow, from 0 to 1. */
  starts: number;
  breaks: boolean;
  /** How it moves when the building breathes, and how flat it gets when it bursts. */
  breath: number;
  beat: number;
  opens: number;
  flat: THREE.Vector3;
  holds: number | undefined;
  /** How it lies in the end: turned about a point and then moved. */
  pivot: THREE.Vector3;
  falls: THREE.Quaternion;
  drop: THREE.Vector3;
  /** The same once all of it is destroyed, if what it lies on gives way then. */
  low?: { falls: THREE.Quaternion; drop: THREE.Vector3 };
}

const ORIGIN: Spot = { x: 0, z: 0, heading: 0 };
/** Nothing is lifted further than this because of a bump. */
const MOST_LIFT_M = 0.45;
const SPOKES = 48;
/** Rings of the earth around it, as metres from the edge of the base. */
const SKIRT = [-1.1, -0.1, 0.55, 1.4];

/** How far the base is, from 0 to 1. One sees soon that something is about to grow. */
const spread = (t: number) => Math.sin((Math.PI / 2) * Math.min(1, Math.max(0, t)));

const UP = new THREE.Vector3(0, 1, 0);
/** How a pod looks when it has burst. */
const FLAT = [1.34, 0.2, 1.18] as const;

/** How long a pod takes to grow again. */
const SPROUT_SECONDS = 5;

export class BroodModel implements MovingModel {
  readonly geometry: THREE.BufferGeometry;
  /** The first one carries the base. */
  readonly bones: number;
  readonly parts: readonly Part[];
  readonly rim: number;
  readonly places: number;
  readonly plan: Plan;
  readonly earth = this;
  readonly #layout: Layout;
  /** The first of the bubbles, which come after everything else. */
  readonly #slime: number;
  /** What fills the pit in the end, if there is one that has to be filled. */
  readonly #rubble: number | undefined;

  constructor(kind: BroodKind, shapeOf: Shapes) {
    const layout = LAYOUTS[kind];
    [this.#layout, this.rim] = [layout, layout.rim];
    const mesh = new Joined();
    const base = shapeFor(layout.base, 0, shapeOf);
    const sunk = new THREE.Matrix4().makeTranslation(0, -layout.sunk, 0);
    const cool = layout.base === "burrow" ? 1 : 0;
    mesh.add(BASES[layout.base](base), sunk, 0, {
      paint: () => 0,
      light: LIGHTS[layout.base],
      cool,
    });
    let top = new Relief(mesh.points);
    let low: Relief | undefined;
    let bones = 1;
    if (layout.base === "burrow") {
      // What broke off lies on what is left of the earth then.
      const rest = new Joined();
      const flat = new THREE.Matrix4().makeScale(1, 1 - SQUASHED.burrow, 1);
      for (const shape of [base, rubble().applyMatrix4(flat.clone().invert())])
        rest.add(shape, flat, 0, { paint: () => 0, light: () => 1 });
      low = new Relief(rest.points);
    }
    this.parts = layout.pieces.map((piece, i) => {
      const heap = piece.shape === "heap";
      const before = heap ? mesh.points.length : 0;
      const part = this.#put(mesh, shapeFor(piece.shape, i, shapeOf), piece, bones, top, low);
      if (heap) {
        // What breaks off after that comes to lie on it.
        const all = mesh.points;
        top = new Relief(all);
        for (const point of all.slice(before))
          point.sub(part.root).multiply(part.flat).add(part.root);
        low = new Relief(all);
      }
      bones += part.bones.length;
      const first = 0.4 * layout.spreads;
      const share = layout.order(i) / (layout.pieces.length - 1);
      part.starts = first + (1 - layout.lasts - first) * share;
      return part;
    });
    this.#slime = bones;
    for (const { x, z, wide } of layout.bubbles ?? []) {
      const place = new THREE.Matrix4().makeScale(wide, wide, wide);
      place.setPosition(x, layout.slime ?? 0, z);
      mesh.add(bubble(), place, bones++, { paint: () => 0, light: () => 1.25 });
    }
    if (layout.base === "burrow") {
      this.#rubble = bones;
      mesh.add(rubble(), new THREE.Matrix4().makeTranslation(0, BELOW_M, 0), bones++, {
        paint: () => 0,
        light: () => DRY,
        cool,
      });
    }
    this.bones = bones;
    this.places = bones + Math.ceil(bones / NUMBERS_PER_BONE);
    this.geometry = mesh.finish();
    // How far it has grown is up to `pose`.
    const parts = this.parts.map(({ holds }) => {
      return holds === undefined ? { starts: 0 } : { starts: 0, holds };
    });
    this.plan = { parts, sprout_s: SPROUT_SECONDS, apart_s: 0.17, ruin_s: 2.6 };
  }

  #put(
    mesh: Joined,
    shape: THREE.BufferGeometry,
    copy: Piece,
    bone: number,
    top: Relief,
    low?: Relief,
  ): Part & { starts: number } {
    const { around, out, turn, leans, size, tall, breaks, side, lit } = copy;
    const angle = THREE.MathUtils.degToRad(around);
    const outwards = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle));
    const root = outwards.clone().multiplyScalar(out).setY(this.#layout.foot);
    const turned = new THREE.Quaternion()
      .setFromAxisAngle(UP, angle + THREE.MathUtils.degToRad(turn))
      .multiply(
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(1, 0, 0),
          THREE.MathUtils.degToRad(leans),
        ),
      );
    const scale = new THREE.Vector3(copy.mirrored ? -size : size, size * tall, size);
    const place = new THREE.Matrix4().compose(root, turned, scale);
    const tip = copy.shape === "pod" ? undefined : PAINTED[copy.shape];
    const look: Look = {
      paint: (y) => (tip ? step(tip[0], tip[1], y) : 0),
      light: (_x, y) => (lit ? lit[0] + (lit[1] - lit[0]) * step(0, LIT_FROM_M, y) : 1),
      cool: breaks === undefined ? 1 : 0,
    };
    const up = UP.clone().applyQuaternion(turned);
    shape.computeBoundingBox();
    const long = (shape.boundingBox?.max.y ?? 1) * size * tall;
    const along = new THREE.Vector3().crossVectors(UP, outwards).multiplyScalar(side);
    const inwards = THREE.MathUtils.degToRad(copy.inwards);
    const way = along
      .multiplyScalar(Math.cos(inwards))
      .addScaledVector(outwards, -Math.sin(inwards));
    const part = {
      ...{ root, up, long, starts: 0, breaks: breaks !== undefined },
      ...{ breath: copy.breath, beat: copy.beat, opens: copy.opens ?? 0, holds: copy.holds },
      flat: new THREE.Vector3(...(copy.flat ?? FLAT)),
    };
    if (breaks === undefined) {
      mesh.add(shape, place, bone, look);
      if (copy.shape === "heap") mesh.add(filling(), place, bone, { ...look, light: () => 0.7 });
      const falls = new THREE.Quaternion().setFromUnitVectors(
        up,
        way
          .multiplyScalar(copy.slumps ?? 0)
          .add(UP)
          .normalize(),
      );
      return { ...part, bones: [bone], pivot: root, falls, drop: new THREE.Vector3(0, 0.14, 0) };
    }
    const pivot = root.clone().addScaledVector(up, breaks * size * tall);
    const [stump, piece] = broken(shape, breaks, copy.shape === "rib" ? undefined : THIN);
    mesh.add(stump, place, bone, look);
    const points = mesh.add(piece, place, bone + 1, look);
    const lies = top.rest(points, pivot, up, way);
    const later = low?.rest(points, pivot, up, way);
    return { ...part, bones: [bone, bone + 1], pivot, ...lies, ...(later && { low: later }) };
  }

  pose(
    out: Float32Array,
    { grown, ruined, sprout, down, covered = 0 }: Stage,
    { seconds }: Pick<Work, "seconds">,
    at = 0,
  ): void {
    const { spreads, deep, low = 0.35, lasts, settles, base } = this.#layout;
    const light = (bone: number, much: number) => {
      out[at + this.bones * NUMBERS_PER_BONE + bone] = much;
    };
    const wide = spread(grown / spreads);
    // What does not even stand out of the ground at first is not there either.
    const least = low === 0 ? 0 : 0.15;
    const across = least + (1 - least) * wide;
    scale.set(across, low + (1 - low) * wide, across);
    // A mound falls in, and the rubble fills its pit. Of a bed one still sees the teeth.
    // Nor does it stand high around a pit that has not broken open yet.
    scale.y *= 1 - SQUASHED[base] * Math.max(ruined, covered);
    move.set(0, (wide - 1) * deep + RUINED[base] * ruined, 0);
    write(out, at, matrix.compose(move, turn.identity(), scale));
    bedded.copy(matrix);
    light(0, 1 - 0.5 * ruined);
    // What will stand in the dark comes up in daylight then.
    const day = 1 + 1.3 * covered;
    this.parts.forEach((part, i) => {
      const { root, up, long, pivot, breath, beat } = part;
      const again = sprout[i] ?? 1;
      const fallen = down[i] ?? 0;
      const much = Math.min(1, Math.max(0, (grown - part.starts) / lasts)) * again;
      const grows = step(0, 1, much);
      const [stays = 0, comesOff] = part.bones;
      if (part.breaks) {
        // It pushes up out of the earth.
        scale.setScalar(0.3 + 0.7 * grows);
        move.copy(up).multiplyScalar((part.opens ? -0.41 : -0.36) * long * (1 - grows));
        const bends = breath * Math.sin(0.9 * seconds + beat) * (1 - fallen) * (1 - ruined);
        tipped(turn, root, bends + part.opens * (1 - grows));
      } else {
        // It swells, and is never quite still. The faster it grows, the more.
        const now = Math.sin(seconds * (1.5 + 1.6 * (1 - grows)) + beat);
        const swells = (1 - fallen) * (breath + 0.05 * (1 - grows)) * now;
        const size = 0.02 + 0.98 * grows;
        scale.set(size * (1 + swells), size * (1 - 0.4 * swells), size * (1 + swells));
        const sinks = -0.75 * (1 - Math.min(1, 5 * much));
        move.set(0, sinks, 0);
        turn.identity();
      }
      about(matrix, root, turn, scale, move);
      if (!part.breaks) {
        // It gives way at once and then comes to rest.
        const t = 1 - (1 - fallen) ** 2;
        scale.set(1, 1, 1).lerp(part.flat, t);
        move
          .copy(part.drop)
          .multiplyScalar(t)
          .setY(part.drop.y * t + settles * ruined);
        matrix.premultiply(about(after, pivot, turn.identity().slerp(part.falls, t), scale, move));
        write(out, at + stays * NUMBERS_PER_BONE, matrix);
        light(stays, (1 - 0.5 * t) * (1 - 0.45 * ruined));
        return;
      }
      if (comesOff !== undefined) {
        // Slowly at first, like anything tall, and a little up again when it hits the ground.
        const t = fallen < 0.82 ? (fallen / 0.82) ** 2.4 : 1;
        const bounce = fallen < 0.82 ? 0 : Math.sin(((fallen - 0.82) / 0.18) * Math.PI);
        turn.identity().slerp(part.falls, t);
        move.copy(part.drop);
        if (part.low) {
          turn.slerp(part.low.falls, t * ruined);
          move.lerp(part.low.drop, ruined);
        }
        move.multiplyScalar(t);
        move.y += 0.22 * bounce + settles * ruined;
        about(after, pivot, turn, scale.set(1, 1, 1), move).multiply(matrix);
        write(out, at + comesOff * NUMBERS_PER_BONE, after);
        light(comesOff, (1 - 0.4 * ruined) * day);
      }
      // The stump gives way as well once there is nothing that holds it.
      tipped(turn, root, 9 * ruined);
      about(after, root, turn, scale.set(1, 1, 1), move.set(0, -0.7 * ruined, 0)).multiply(matrix);
      write(out, at + stays * NUMBERS_PER_BONE, after);
      light(stays, (1 - 0.45 * ruined) * day);
    });
    if (this.#rubble !== undefined) {
      // It is made where it is while nobody sees it. Earth that is pushed up from below bulges.
      const up = Math.max(ruined, covered);
      const bulge = BULGE_M * covered * (1 - ruined);
      scale.set(across, 1 + (wide - 1) * covered * (1 - ruined), across);
      move.set(0, scale.y * (bulge - BELOW_M) + BELOW_M * (1 - up), 0);
      write(
        out,
        at + this.#rubble * NUMBERS_PER_BONE,
        matrix.compose(move, turn.identity(), scale),
      );
      light(this.#rubble, 1 - 0.45 * ruined);
    }
    this.#layout.bubbles?.forEach(({ x, z, every }, i) => {
      const bone = this.#slime + i;
      const size = blown((seconds / every + 0.37 * i) % 1) * step(0.5, 0.8, grown) * (1 - ruined);
      move.set(x, this.#layout.slime ?? 0, z);
      // Just before it bursts it is higher than wide.
      scale.set(size, size * (0.5 + 0.6 * size), size);
      about(matrix, move, turn.identity(), scale, side.set(0, 0, 0)).premultiply(bedded);
      write(out, at + bone * NUMBERS_PER_BONE, matrix);
      light(bone, 1);
    });
  }

  /** How it lies on uneven ground: along the slope, and nowhere below a bump. */
  lieOn(ground: Ground, spot = ORIGIN): Lie {
    const [sin, cos] = [Math.sin(spot.heading), Math.cos(spot.heading)];
    const heights: [x: number, z: number, high: number][] = [];
    for (const share of [0, 0.3, 0.55, 0.8, 1]) {
      const count = share === 0 ? 1 : 16;
      for (let i = 0; i < count; i++) {
        const angle = (2 * Math.PI * i) / count;
        const [x, z] = [share * this.rim * Math.cos(angle), share * this.rim * Math.sin(angle)];
        heights.push([x, z, ground(spot.x + cos * x - sin * z, spot.z + sin * x + cos * z)]);
      }
    }
    let [sum, alongX, alongZ, square] = [0, 0, 0, 0];
    for (const [x, z, high] of heights) {
      sum += high;
      alongX += x * high;
      alongZ += z * high;
      square += x * x;
    }
    const lie = { high: sum / heights.length, x: alongX / square, z: alongZ / square };
    const bump = heights.reduce(
      (most, [x, z, high]) => Math.max(most, high - lie.high - lie.x * x - lie.z * z),
      0,
    );
    return { ...lie, high: lie.high + Math.min(MOST_LIFT_M, bump) };
  }

  skirt(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    const count = SPOKES * SKIRT.length;
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * count), 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(3 * count), 3));
    const soil = new Uint8Array(4 * count);
    for (let i = 0; i < count; i++) soil[4 * i] = 170 + 60 * hash(i, 77);
    geometry.setAttribute("soil", new THREE.BufferAttribute(soil, 4, true));
    geometry.setAttribute("cover", new THREE.BufferAttribute(new Uint8Array(4 * count), 4, true));
    const faces: number[] = [];
    for (let ring = 1; ring < SKIRT.length; ring++) {
      for (let i = 0; i < SPOKES; i++) {
        const [a, b] = [ring * SPOKES + i, ring * SPOKES + ((i + 1) % SPOKES)];
        faces.push(a - SPOKES, b - SPOKES, a, b - SPOKES, b, a);
      }
    }
    geometry.setIndex(faces);
    return geometry;
  }

  drape(
    geometry: THREE.BufferGeometry,
    grown: number,
    lie: Lie,
    ground: Ground,
    spot = ORIGIN,
  ): void {
    const { spreads, heap } = this.#layout;
    const wide = spread(grown / spreads);
    const [sin, cos] = [Math.sin(spot.heading), Math.cos(spot.heading)];
    const at = geometry.getAttribute("position");
    SKIRT.forEach((from, ring) => {
      for (let i = 0; i < SPOKES; i++) {
        const angle = (2 * Math.PI * i) / SPOKES;
        const rough = vary(i, 31 + ring);
        const out = (0.15 + 0.85 * wide) * this.rim + (0.3 + 0.7 * wide) * from + 0.14 * rough;
        const [x, z] = [out * Math.cos(angle), out * Math.sin(angle)];
        const [mapX, mapZ] = [spot.x + cos * x - sin * z, spot.z + sin * x + cos * z];
        const real = ground(mapX, mapZ);
        const own = lie.high + lie.x * x + lie.z * z + heap * wide - 0.5 * (1 - wide);
        const y =
          ring < 2
            ? own + (ring === 0 ? -0.1 : 0.08 * rough)
            : ring === 2
              ? real + 0.45 * Math.max(0, own - real) + 0.05 * rough - 0.1 * (1 - wide)
              : real - 0.18;
        at.setXYZ(ring * SPOKES + i, mapX, y, mapZ);
      }
    });
    at.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
}

const [matrix, after, bedded] = [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()];
const [scale, move, axis, side] = [
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
];
const turn = new THREE.Quaternion();

/** Turned about its foot to the outside, so many degrees. */
const tipped = (out: THREE.Quaternion, root: THREE.Vector3, degrees: number) =>
  out.setFromAxisAngle(
    axis.crossVectors(UP, side.copy(root).setY(0).normalize()),
    THREE.MathUtils.degToRad(degrees),
  );

/** How large a bubble is while it goes from 0 to 1: it swells, and is gone all at once. */
const blown = (t: number) => (t < 0.8 ? Math.sin((Math.PI / 2) * (t / 0.8)) : 0.001);

/** The same shape with other places for its points. */
function changed(
  shape: THREE.BufferGeometry,
  place: (x: number, y: number, z: number, up: number) => number,
): THREE.BufferGeometry {
  const copy = shape.clone();
  const [at, normal] = [copy.getAttribute("position"), copy.getAttribute("normal")];
  for (let i = 0; i < at.count; i++) {
    at.setY(i, place(at.getX(i), at.getY(i), at.getZ(i), normal.getY(i)));
  }
  return copy;
}

const filled = (bed: THREE.BufferGeometry) =>
  changed(bed, (x, y, z, up) =>
    up > 0.2 && Math.hypot(x, z) < BOWL.within && y < BOWL.high
      ? y + (BOWL.high - y) * BOWL.filled
      : y,
  );
/** The pit ends above the ground. Nobody sees that, as it is black by then. */
const dug = (mound: THREE.BufferGeometry) =>
  changed(mound, (x, y, z) => (Math.hypot(x, z) < PIT.within ? Math.max(y, PIT.black) : y));
type Bases<T> = Readonly<Record<Layout["base"], T>>;
const RUINED: Bases<number> = { mound: -0.75, bed: 0.35, basin: 0, burrow: 0 };
/** How much lower it is when it has fallen in, as a share. */
const SQUASHED: Bases<number> = { mound: 0.45, bed: 0, basin: 0, burrow: 0.5 };
/** Rubble that is not there yet is so far in the ground. */
const BELOW_M = -1.7;
const BULGE_M = 0.5;
const BASES: Bases<(shape: THREE.BufferGeometry) => THREE.BufferGeometry> = {
  ...{ mound: dug, bed: filled, basin: (shape) => shape, burrow: (shape) => shape },
};

/** How light each point of them is. */
const LIGHTS: Bases<Look["light"]> = {
  mound: (x, y, z) => (Math.hypot(x, z) < PIT.within ? step(PIT.black, PIT.light, y) : 1),
  bed: (x, y, z) => {
    const teeth = Math.hypot(x, z) > 3.9 ? step(BED.from, BED.to, y) : 0;
    return BED.light + (BED.teeth - BED.light) * teeth;
  },
  basin: () => 1,
  burrow: () => DRY,
};
