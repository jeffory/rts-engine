/**
 * What of the larder is made in code: the basin, the ribs of its cage, the
 * bubbles in its slime and what fills the heap of scrap. They take their surface from two pictures that are in
 * `brood.glb` beside those of the models.
 */

import * as THREE from "three";
import { hash } from "../terrain/noise.ts";

/** All in pixels. */
const PICTURE = { width: 2048, height: 3072 };
/** The empty basin from straight above. */
const FROM_ABOVE = { left: 1024, top: 2048, side: 1024 };
/** Bones that lie straight from left to right, one above the other. */
const BONES = { left: 1024, top: 1536, wide: 512, high: 64, count: 8 };

/** Dark rust, from the back of the heap. */
const RUST = { left: 264, top: 2696, side: 108 };

const spot = (x: number, y: number) => [x / PICTURE.width, y / PICTURE.height] as const;
/** From -1 to 1, always the same for the same two numbers. */
const vary = (a: number, b: number) => 2 * hash(a, b) - 1;

class Mesh {
  readonly #position: number[] = [];
  readonly #uv: number[] = [];
  readonly #faces: number[] = [];

  point(x: number, y: number, z: number, [u, v]: readonly [number, number]): number {
    this.#uv.push(u, v);
    return this.#position.push(x, y, z) / 3 - 1;
  }

  /** Seen from outside, against the clock. */
  face(...three: readonly [number, number, number]): void {
    this.#faces.push(...three);
  }

  finish(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.#position, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.#uv, 2));
    geometry.setIndex(this.#faces);
    geometry.computeVertexNormals();
    return geometry;
  }
}

/**
 * The basin from its middle outwards: how high it is so many metres away, and
 * where in the picture that is, as a share of the way to its edge. The outer
 * wall shows the ring of earth once more from there inwards.
 */
const BASIN: readonly (readonly [out: number, high: number, seen: number])[] = [
  [1.3, 0.3, 0.345],
  [2.2, 0.34, 0.585],
  [2.8, 0.52, 0.745],
  [3.15, 0.85, 0.835],
  [3.45, 1.24, 0.88],
  [3.95, 1.3, 0.93],
  [4.3, 0.8, 0.985],
  [4.5, -0.4, 0.865],
];
const EARTH_FROM = 3.1;

/** So far on the way out in the picture, in the direction of x and z. */
function seenAt(x: number, z: number, share: number): readonly [number, number] {
  const { left, top, side } = FROM_ABOVE;
  const much = (share * side) / 2 / Math.max(Math.hypot(x, z), 0.001);
  return spot(left + side / 2 + much * x, top + side / 2 + much * z);
}
const SPOKES = 36;

export function basin(): THREE.BufferGeometry {
  const mesh = new Mesh();
  const middle = mesh.point(0, 0.3, 0, seenAt(0, 0, 0));
  const rings = BASIN.map(([out, high, seen], ring) =>
    Array.from({ length: SPOKES }, (_, i) => {
      const angle = (2 * Math.PI * i) / SPOKES;
      // Its clods are uneven, and what is in it only lies in folds.
      const rough = out > EARTH_FROM ? 0.13 : 0.05;
      const reach = out + (ring < BASIN.length - 1 ? rough * vary(i, 41 + ring) : 0);
      const y = high + rough * vary(i, 51 + ring);
      const [x, z] = [reach * Math.sin(angle), reach * Math.cos(angle)];
      return mesh.point(x, y, z, seenAt(x, z, seen));
    }),
  );
  rings.forEach((ring, k) => {
    ring.forEach((here, i) => {
      const next = ring[(i + 1) % SPOKES] ?? 0;
      const [inside, beside] = [rings[k - 1]?.[i], rings[k - 1]?.[(i + 1) % SPOKES]];
      if (inside === undefined || beside === undefined) mesh.face(middle, here, next);
      else {
        mesh.face(inside, here, next);
        mesh.face(inside, next, beside);
      }
    });
  });
  return mesh.finish();
}

/** One rib from its foot to its tip, seen from the side. It bends to the outside first. */
const BOW = new THREE.CatmullRomCurve3(
  (
    [
      [0, -0.4],
      [0.5, 0.75],
      [0.78, 1.9],
      [0.72, 3],
      [0.3, 4.05],
      [-0.5, 4.9],
      [-1.55, 5.45],
      [-2.65, 5.7],
    ] as const
  ).map(([out, high]) => new THREE.Vector3(0, high, out)),
);
const [LENGTHS, SIDES] = [11, 5];
const THICK: readonly (readonly [at: number, radius: number])[] = [
  [0, 0.21],
  [0.35, 0.2],
  [0.75, 0.15],
  [1, 0.07],
];

/** `like` says which bone of the picture it looks like. */
export function bow(like: number): THREE.BufferGeometry {
  const mesh = new Mesh();
  const { left, top, wide, high, count } = BONES;
  const [place, way, out] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  // Every other one is seen from its other end.
  const turned = Math.floor(like / count) % 2 === 1;
  const across = (share: number) => left + 3 + (wide - 6) * (turned ? 1 - share : share);
  const down = (share: number) => top + (like % count) * high + 5 + (high - 10) * share;
  const rings = Array.from({ length: LENGTHS + 1 }, (_, ring) => {
    const t = ring / LENGTHS;
    BOW.getPointAt(t, place);
    BOW.getTangentAt(t, way);
    out.set(0, -way.z, way.y);
    // A little knotty, as no bone is even.
    const radius = between(THICK, t) * (1 + 0.09 * vary(ring, 61 + like));
    return Array.from({ length: SIDES }, (_, i) => {
      const angle = (2 * Math.PI * i) / SIDES;
      const [x, o] = [radius * Math.cos(angle), radius * Math.sin(angle)];
      // Its back shows the same as its front.
      const v = 1 - Math.abs(1 - (2 * i) / SIDES);
      return mesh.point(
        place.x + x,
        place.y + o * out.y,
        place.z + o * out.z,
        spot(across(t), down(v)),
      );
    });
  });
  const end = BOW.getPointAt(1).add(BOW.getTangentAt(1).multiplyScalar(0.12));
  const tip = mesh.point(end.x, end.y, end.z, spot(across(1), down(0.5)));
  rings.forEach((ring, k) => {
    ring.forEach((here, i) => {
      const next = ring[(i + 1) % SIDES] ?? 0;
      const [above, beside] = [rings[k + 1]?.[i], rings[k + 1]?.[(i + 1) % SIDES]];
      if (above === undefined || beside === undefined) mesh.face(here, tip, next);
      else {
        mesh.face(here, above, beside);
        mesh.face(here, beside, next);
      }
    });
  });
  return mesh.finish();
}

function between(all: readonly (readonly [at: number, value: number])[], t: number): number {
  const next = all.findIndex(([at]) => at >= t);
  const [to, value] = all[next] ?? [1, 0];
  const [from, before] = all[next - 1] ?? [to - 1, value];
  return before + ((value - before) * (t - from)) / (to - from);
}

/** Half a ball of slime, one metre wide. */
export function bubble(): THREE.BufferGeometry {
  const mesh = new Mesh();
  const add = (x: number, y: number, z: number) =>
    mesh.point(x, y, z, seenAt(x, z, 0.26 * Math.hypot(x, z)));
  const around = 8;
  const rings = [0, 0.6, 1.1].map((up) =>
    Array.from({ length: around }, (_, i) => {
      const angle = (2 * Math.PI * i) / around;
      const out = 0.5 * Math.cos(up);
      return add(out * Math.sin(angle), 0.45 * Math.sin(up), out * Math.cos(angle));
    }),
  );
  const end = add(0, 0.45, 0);
  rings.forEach((ring, k) => {
    ring.forEach((here, i) => {
      const next = ring[(i + 1) % around] ?? 0;
      const [above, beside] = [rings[k + 1]?.[i], rings[k + 1]?.[(i + 1) % around]];
      if (above === undefined || beside === undefined) mesh.face(here, next, end);
      else {
        mesh.face(here, next, beside);
        mesh.face(here, beside, above);
      }
    });
  });
  return mesh.finish();
}

/** One can see between the plates of the heap. This is what is behind them. */
export function filling(): THREE.BufferGeometry {
  const mesh = new Mesh();
  const around = 11;
  const add = (angle: number, up: number, like: number) => {
    const reach = Math.cos(up) * (1 + 0.1 * vary(like, 71));
    return mesh.point(
      -0.15 + 2.1 * reach * Math.sin(angle),
      1.95 * Math.sin(up) * (1 + 0.08 * vary(like, 72)),
      -0.3 + 2.1 * reach * Math.cos(angle),
      spot(RUST.left + RUST.side * hash(like, 73), RUST.top + RUST.side * hash(like, 74)),
    );
  };
  const rings = [0, 0.45, 0.9].map((up, ring) =>
    Array.from({ length: around }, (_, i) =>
      add((2 * Math.PI * (i + ring / 2)) / around, up, i + around * ring),
    ),
  );
  const end = add(0, Math.PI / 2, 99);
  rings.forEach((ring, k) => {
    ring.forEach((here, i) => {
      const next = ring[(i + 1) % around] ?? 0;
      const [above, beside] = [rings[k + 1]?.[i], rings[k + 1]?.[(i + 1) % around]];
      if (above === undefined || beside === undefined) mesh.face(here, next, end);
      else {
        mesh.face(here, next, above);
        mesh.face(next, beside, above);
      }
    });
  });
  return mesh.finish();
}
