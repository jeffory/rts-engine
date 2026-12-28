/**
 * Puts the two buildings of the swarm together from the parts in `brood.glb`,
 * and says where each part is while they grow, break and fall down. The front
 * is towards -z.
 */

import * as THREE from "three";
import { hash } from "../terrain/noise.ts";
import { broken } from "./brood-break.ts";
import { NUMBERS_PER_BONE, step } from "./joints.ts";

export type BroodKind = "hive" | "nest";
export const isBrood = (name: string): name is BroodKind => name in LAYOUTS;

/** One copy of a part in a building. */
interface Piece {
  shape: "rib" | "pod" | "open_pod";
  /** Where it grows from: degrees around the middle, and metres from there. */
  around: number;
  out: number;
  /** In degrees. It faces the middle, and leans away from it. */
  turn: number;
  leans: number;
  /** Compared to the model, and how much higher than that. */
  size: number;
  tall: number;
  mirrored: boolean;
  /** It breaks at this height of the model, if it does not just burst. */
  breaks?: number;
  /** Which way it falls: along the ring to one side, and so far to the middle. */
  side: 1 | -1;
  inwards: number;
  /** How far one tips over that has burst, as a slope. */
  slumps?: number;
}

interface Layout {
  base: "mound" | "bed";
  /** How far the base is below its place in the file, in metres. */
  sunk: number;
  /** Where the feet of the pieces are. */
  foot: number;
  /** From the middle to the edge of the base. */
  rim: number;
  /** How high the earth reaches on that edge. */
  heap: number;
  /** When it is all there, while it grows from 0 to 1, and how deep it begins. */
  spreads: number;
  deep: number;
  pieces: readonly Piece[];
  /** How long a piece takes, out of the time for everything. */
  lasts: number;
  /** What lies on a destroyed one comes down by this much. */
  settles: number;
}

/** From -1 to 1, always the same for the same two numbers. */
const vary = (a: number, b: number) => 2 * hash(a, b) - 1;

const RIBS = 9;
const ribs = Array.from({ length: RIBS }, (_, i): Piece => {
  return {
    shape: "rib",
    around: (360 * (i + 0.5)) / RIBS + 5 * vary(i, 11),
    out: 5.35 + 0.15 * vary(i, 12),
    turn: 7 * vary(i, 13),
    leans: 9 + 3 * vary(i, 14),
    size: 1 + 0.05 * vary(i, 15),
    tall: 1.03 + 0.06 * vary(i, 16),
    mirrored: i % 2 === 1,
    breaks: 3.1 + 0.7 * vary(i, 17),
    side: i % 3 === 0 ? -1 : 1,
    inwards: 34 + 16 * vary(i, 18),
  };
});

const RING = 11;
const pods = Array.from({ length: RING + 1 }, (_, i): Piece => {
  // The first one is in the middle.
  const open = [1, 3, 5, 8, 10].includes(i);
  return {
    shape: open ? "open_pod" : "pod",
    around: (360 * i) / RING + 3 * vary(i, 21),
    out: i === 0 ? 0 : 2.95 + 0.14 * vary(i, 22),
    turn: 30 * vary(i, 23),
    leans: i === 0 ? 0 : 3 + 3 * vary(i, 24),
    size: (open ? 1.04 : 1.15) + 0.05 * vary(i, 25),
    tall: 1.12 + 0.06 * vary(i, 26),
    mirrored: false,
    side: i % 2 ? -1 : 1,
    inwards: 180 * vary(i, 27),
    slumps: 0.4 + 0.25 * vary(i, 28),
  };
});

const LAYOUTS: Readonly<Record<BroodKind, Layout>> = {
  hive: {
    ...{ base: "mound", sunk: 1.9, foot: -0.15, rim: 7.5, heap: 0.35 },
    ...{ spreads: 0.34, deep: 0.95, pieces: ribs, lasts: 0.3, settles: -1 },
  },
  nest: {
    ...{ base: "bed", sunk: 1.3, foot: 0.16, rim: 4.1, heap: 0.4 },
    ...{ spreads: 0.36, deep: 0.45, pieces: pods, lasts: 0.3, settles: 0.3 },
  },
};

/** The middle of the bed is a bowl. On uneven ground earth would lie in it. */
const BOWL = { within: 3.6, high: 1.86, filled: 0.7 };
/** The pit of the mound: how far it reaches, and from where to where it gets black. */
const PIT = { within: 2.8, black: 2.75, light: 3.7 };
/** Whoever owns it shows on the tips of ribs and on the caps of pods, from here up to there. */
const PAINTED = { rib: [8, 9.8], open_pod: [2.36, 2.52] } as const;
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
  /** How it lies in the end: turned about a point and then moved. */
  pivot: THREE.Vector3;
  falls: THREE.Quaternion;
  drop: THREE.Vector3;
}

/** How far a building is with everything that happens to it, from 0 to 1. */
export interface Stage {
  grown: number;
  ruined: number;
  /** For each part, how far it has grown again, and how far it has fallen. */
  sprout: Float32Array;
  down: Float32Array;
}

/** The ground below a building: a height in its middle, and how it rises along x and z. */
export interface Lie {
  high: number;
  x: number;
  z: number;
}
export interface Spot {
  x: number;
  z: number;
  heading: number;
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
const FLAT = new THREE.Vector3(1.34, 0.2, 1.18);

type Shapes = (name: string) => THREE.BufferGeometry | undefined;

export class BroodModel {
  readonly geometry: THREE.BufferGeometry;
  /** The first one carries the base. */
  readonly bones: number;
  readonly parts: readonly Part[];
  readonly rim: number;
  /** After the bones come numbers for how light each is, in as many places. */
  readonly places: number;
  readonly #layout: Layout;

  constructor(kind: BroodKind, shapeOf: Shapes) {
    const layout = LAYOUTS[kind];
    [this.#layout, this.rim] = [layout, layout.rim];
    const mesh = new Joined();
    const base = shapeOf(layout.base);
    if (!base) throw new Error(`there is no ${layout.base}`);
    const sunk = new THREE.Matrix4().makeTranslation(0, -layout.sunk, 0);
    mesh.add(layout.base === "bed" ? filled(base) : dug(base), sunk, 0, {
      paint: () => 0,
      light: (x, y, z) => {
        if (layout.base === "bed") {
          const teeth = Math.hypot(x, z) > 3.9 ? step(BED.from, BED.to, y) : 0;
          return BED.light + (BED.teeth - BED.light) * teeth;
        }
        return Math.hypot(x, z) < PIT.within ? step(PIT.black, PIT.light, y) : 1;
      },
    });
    const top = new Relief(mesh.points);
    let bones = 1;
    this.parts = layout.pieces.map((piece, i) => {
      const shape = shapeOf(piece.shape);
      if (!shape) throw new Error(`there is no ${piece.shape}`);
      const part = this.#put(mesh, shape, piece, bones, top);
      bones += part.bones.length;
      // Those next to each other do not come up one after the other.
      const rank = (i * 4) % layout.pieces.length;
      const order = layout.base === "bed" && i > 0 ? 1 + (((i - 1) * 4) % RING) : rank;
      const first = 0.4 * layout.spreads;
      part.starts = first + ((1 - layout.lasts - first) * order) / (layout.pieces.length - 1);
      return part;
    });
    this.bones = bones;
    this.places = bones + Math.ceil(bones / NUMBERS_PER_BONE);
    this.geometry = mesh.finish();
  }

  #put(
    mesh: Joined,
    shape: THREE.BufferGeometry,
    copy: Piece,
    bone: number,
    top: Relief,
  ): Part & { starts: number } {
    const { around, out, turn, leans, size, tall, breaks, side } = copy;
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
      light: () => 1,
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
    const part = { root, up, long, starts: 0, breaks: breaks !== undefined };
    if (breaks === undefined) {
      mesh.add(shape, place, bone, look);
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
    const [stump, piece] = broken(shape, breaks);
    mesh.add(stump, place, bone, look);
    const points = mesh.add(piece, place, bone + 1, look);
    return { ...part, bones: [bone, bone + 1], pivot, ...top.rest(points, pivot, up, way) };
  }

  /** Writes the bones of one copy. `seconds` are those of the battle, for its breath. */
  pose(out: Float32Array, { grown, ruined, sprout, down }: Stage, seconds: number, at = 0): void {
    const { spreads, deep, lasts, settles, base } = this.#layout;
    const light = (bone: number, much: number) => {
      out[at + this.bones * NUMBERS_PER_BONE + bone] = much;
    };
    const wide = spread(grown / spreads);
    scale.set(0.15 + 0.85 * wide, 0.35 + 0.65 * wide, 0.15 + 0.85 * wide);
    // A mound falls in, and the rubble fills its pit. Of a bed one still sees the teeth.
    if (base === "mound") scale.y *= 1 - 0.45 * ruined;
    move.set(0, (wide - 1) * deep + (base === "mound" ? -0.75 : 0.35) * ruined, 0);
    write(out, at, matrix.compose(move, turn.identity(), scale));
    light(0, 1 - 0.5 * ruined);
    this.parts.forEach((part, i) => {
      const { root, up, long, pivot } = part;
      const again = sprout[i] ?? 1;
      const fallen = down[i] ?? 0;
      const much = Math.min(1, Math.max(0, (grown - part.starts) / lasts)) * again;
      const grows = step(0, 1, much);
      const [stays = 0, comesOff] = part.bones;
      if (part.breaks) {
        // It pushes up out of the earth.
        scale.setScalar(0.3 + 0.7 * grows);
        move.copy(up).multiplyScalar(-0.36 * long * (1 - grows));
      } else {
        // It swells, and is never quite still. The faster it grows, the more.
        const beat = Math.sin(seconds * (1.5 + 1.6 * (1 - grows)) + 2.1 * i);
        const breath = (1 - fallen) * (0.013 + 0.05 * (1 - grows)) * beat;
        const size = 0.02 + 0.98 * grows;
        scale.set(size * (1 + breath), size * (1 - 0.4 * breath), size * (1 + breath));
        const sinks = -0.75 * (1 - Math.min(1, 5 * much));
        move.set(0, sinks, 0);
      }
      about(matrix, root, turn.identity(), scale, move);
      if (!part.breaks) {
        // It gives way at once and then comes to rest.
        const t = 1 - (1 - fallen) ** 2;
        scale.set(1, 1, 1).lerp(FLAT, t);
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
        move.copy(part.drop).multiplyScalar(t);
        move.y += 0.22 * bounce + settles * ruined;
        about(after, pivot, turn, scale.set(1, 1, 1), move).multiply(matrix);
        write(out, at + comesOff * NUMBERS_PER_BONE, after);
        light(comesOff, 1 - 0.4 * ruined);
      }
      // The stump gives way as well once there is nothing that holds it.
      turn.setFromAxisAngle(
        axis.crossVectors(UP, side.copy(root).setY(0).normalize()),
        0.16 * ruined,
      );
      about(after, root, turn, scale.set(1, 1, 1), move.set(0, -0.7 * ruined, 0)).multiply(matrix);
      write(out, at + stays * NUMBERS_PER_BONE, after);
      light(stays, 1 - 0.45 * ruined);
    });
  }

  /** How it lies on uneven ground: along the slope, and nowhere below a bump. */
  lieOn(ground: (x: number, z: number) => number, spot = ORIGIN): Lie {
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

  /** Earth for `drape`, with nothing in it yet. */
  skirt(): { geometry: THREE.BufferGeometry } {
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
    return { geometry };
  }

  /** Lays the earth around it, from its edge down to the real ground. */
  drape(
    geometry: THREE.BufferGeometry,
    grown: number,
    lie: Lie,
    ground: (x: number, z: number) => number,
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

const [matrix, after, shift] = [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()];
const [scale, move, axis, side] = [
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
];
const turn = new THREE.Quaternion();

/** out = scaled and turned about a point, and then moved. */
function about(
  out: THREE.Matrix4,
  { x, y, z }: THREE.Vector3,
  turned: THREE.Quaternion,
  size: THREE.Vector3,
  by: THREE.Vector3,
): THREE.Matrix4 {
  out.compose(side.set(x, y, z).add(by), turned, size);
  return out.multiply(shift.makeTranslation(-x, -y, -z));
}

/** The way the shader wants it: three rows. */
function write(out: Float32Array, at: number, { elements }: THREE.Matrix4): void {
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 4; column++) {
      out[at + 4 * row + column] = elements[4 * column + row] ?? 0;
    }
  }
}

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

interface Look {
  paint: (y: number) => number;
  light: (x: number, y: number, z: number) => number;
  /** Skin is greyer than the sun makes it. */
  cool?: number;
}

/** Many shapes as one, with a bone for each of its points. */
class Joined {
  readonly #numbers = {
    position: [] as number[],
    normal: [] as number[],
    uv: [] as number[],
    bone: [] as number[],
    tint: [] as number[],
  };
  readonly #faces: number[] = [];

  add(shape: THREE.BufferGeometry, place: THREE.Matrix4, of: number, look: Look): THREE.Vector3[] {
    const { position, normal, uv, bone, tint } = this.#numbers;
    const [at, facing, corner] = [
      shape.getAttribute("position"),
      shape.getAttribute("normal"),
      shape.getAttribute("uv"),
    ];
    const shade = shape.getAttribute("shade");
    const upright = new THREE.Matrix3().getNormalMatrix(place);
    const first = bone.length;
    const added: THREE.Vector3[] = [];
    for (let i = 0; i < at.count; i++) {
      const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
      const point = new THREE.Vector3(x, y, z).applyMatrix4(place);
      const out = new THREE.Vector3().fromBufferAttribute(facing, i).applyMatrix3(upright);
      position.push(...point.toArray());
      normal.push(...out.normalize().toArray());
      uv.push(corner.getX(i), corner.getY(i));
      const light = look.light(x, y, z) * (shade?.getX(i) ?? 1);
      tint.push(look.paint(y), light, look.cool ?? 0);
      bone.push(of);
      added.push(point);
    }
    const faces = shape.getIndex()?.array ?? [];
    const mirrored = place.determinant() < 0;
    for (let t = 0; t < faces.length; t += 3) {
      const [a = 0, b = 0, c = 0] = [faces[t], faces[t + 1], faces[t + 2]];
      const three = mirrored ? [a, c, b] : [a, b, c];
      this.#faces.push(...three.map((i) => first + i));
    }
    return added;
  }

  /** All corners of all triangles so far, one after the other. */
  get points(): THREE.Vector3[] {
    return this.#faces.map((i) => new THREE.Vector3().fromArray(this.#numbers.position, 3 * i));
  }

  finish(): THREE.BufferGeometry {
    const { position, normal, uv, bone, tint } = this.#numbers;
    const geometry = new THREE.BufferGeometry();
    const attach = (name: string, numbers: number[], size: number) =>
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(numbers, size));
    attach("position", position, 3);
    attach("normal", normal, 3);
    attach("uv", uv, 2);
    attach("tint", tint, 3);
    attach(
      "boneIds",
      bone.flatMap((one) => [one, 0, 0, 0]),
      4,
    );
    attach(
      "boneShares",
      bone.flatMap(() => [1, 0, 0, 0]),
      4,
    );
    geometry.setIndex(this.#faces);
    return geometry;
  }
}

const CELL_M = 0.4;
const REACH_M = 12;

/** How high the base is at each place, for what comes to lie on it. */
class Relief {
  readonly #side = Math.ceil((2 * REACH_M) / CELL_M);
  readonly #high = new Float32Array(this.#side * this.#side);

  /** Takes the corners of triangles. */
  constructor(corners: readonly THREE.Vector3[]) {
    for (let t = 0; t < corners.length; t += 3) {
      const [a, b, c] = [corners[t], corners[t + 1], corners[t + 2]];
      if (!a || !b || !c) continue;
      const steps = Math.ceil((2 * Math.max(a.distanceTo(b), a.distanceTo(c))) / CELL_M) + 1;
      for (let i = 0; i <= steps; i++) {
        for (let k = 0; k <= steps - i; k++) {
          const [u, v] = [i / steps, k / steps];
          const at = this.#cell(
            a.x + u * (b.x - a.x) + v * (c.x - a.x),
            a.z + u * (b.z - a.z) + v * (c.z - a.z),
          );
          const y = a.y + u * (b.y - a.y) + v * (c.y - a.y);
          this.#high[at] = Math.max(this.#high[at] ?? 0, y);
        }
      }
    }
  }

  #cell(x: number, z: number): number {
    const one = (v: number) =>
      Math.min(this.#side - 1, Math.max(0, Math.floor((v + REACH_M) / CELL_M)));
    return one(z) * this.#side + one(x);
  }

  /** How something long that falls one way comes to lie as low as it can. */
  rest(
    points: readonly THREE.Vector3[],
    pivot: THREE.Vector3,
    up: THREE.Vector3,
    way: THREE.Vector3,
  ): { falls: THREE.Quaternion; drop: THREE.Vector3 } {
    let best = { falls: new THREE.Quaternion(), drop: new THREE.Vector3() };
    let lowest = Number.POSITIVE_INFINITY;
    const point = new THREE.Vector3();
    for (let pitch = -32; pitch <= 24; pitch += 2) {
      const angle = THREE.MathUtils.degToRad(pitch);
      const lies = way.clone().multiplyScalar(Math.cos(angle)).addScaledVector(UP, Math.sin(angle));
      const falls = new THREE.Quaternion().setFromUnitVectors(up, lies);
      // Off its stump.
      const drop = way.clone().multiplyScalar(0.7);
      let [room, middle] = [Number.POSITIVE_INFINITY, 0];
      for (const at of points) {
        point.copy(at).sub(pivot).applyQuaternion(falls).add(pivot).add(drop);
        room = Math.min(room, point.y - (this.#high[this.#cell(point.x, point.z)] ?? 0));
        middle += point.y / points.length;
      }
      // It digs in a little.
      drop.y = -room - 0.25;
      if (middle + drop.y >= lowest) continue;
      [lowest, best] = [middle + drop.y, { falls, drop }];
    }
    return best;
  }
}
