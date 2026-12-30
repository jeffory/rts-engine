/**
 * What the mouth of a tunnel consists of: thrown-out earth around a pit that is
 * open to the front and goes below a roof at the back, and the ribs over it. The
 * ground is not cut open. It gets black so soon that nobody sees where it ends.
 */

import * as THREE from "three";
import { hash } from "../terrain/noise.ts";
import { bone, Mesh, spot, vary } from "./code-shapes.ts";
import { step } from "./joints.ts";

/** Clods of the hive's mound, and grey skin that does for stone, in pixels. */
const EARTH = { left: 664, top: 604, wide: 330, high: 410 };
const STONE = { left: 1110, top: 1110, side: 260 };

/** The middle of the pit, seen from that of the building. */
const MIDDLE_Z = 0.2;
/** `seen` is where that is in the picture of the earth, as a share of its height. */
type Ring = readonly [out: number, high: number, light: number, seen: number];
/** The earth from the middle of the pit outwards: to the front, to both sides, and to the back. */
const FRONT: readonly Ring[] = [
  [0.9, 0.1, 0, 0.75],
  [1.6, 0.12, 0.16, 0.45],
  [2, 0.14, 0.5, 0.28],
  [2.35, 0.16, 0.85, 0.13],
  [2.65, 0.14, 1, 0],
  [2.85, 0.04, 1, 0.1],
  [3, -0.12, 1, 0.18],
  [3.2, -0.5, 1, 0.35],
];
const SIDE: readonly Ring[] = [
  [0.9, 0.1, 0, 1],
  [1.75, 0.14, 0, 0.8],
  [1.95, 0.7, 0.06, 0.45],
  [2.15, 1.3, 0.45, 0.22],
  [2.6, 1.65, 1, 0],
  [3.2, 1.05, 1, 0.3],
  [3.65, 0.35, 1, 0.6],
  [4, -0.45, 1, 0.9],
];
const BACK: readonly Ring[] = [
  [0.9, 0.1, 0, 1],
  [1.9, 0.14, 0, 0.8],
  [1.7, 1.7, 0, 0.45],
  [0.3, 2.35, 0.3, 0.22],
  [0.95, 2.75, 1, 0],
  [2, 2, 1, 0.42],
  [2.8, 0.75, 1, 1],
  [3.3, -0.45, 1, 0.6],
];
const SPOKES = 48;
/** The picture is seen once in so many of them, and then the other way round. */
const TURNS_AFTER = 6;
/** The heap reaches further out beside the way in, around the feet of the largest ribs. */
const CORNERS = 0.2;

interface Spot {
  x: number;
  y: number;
  z: number;
  light: number;
  seen: number;
}

/** A place on a ring. At 0 that is behind the pit, and at half a turn in front of it. */
function ringAt(ring: number, angle: number): Spot {
  const off = Math.abs(angle - Math.PI) * (180 / Math.PI);
  const [aside, behind] = [step(28, 60, off), step(92, 150, off)];
  const [front, side, back] = [FRONT[ring], SIDE[ring], BACK[ring]] as [Ring, Ring, Ring];
  const at = (k: 1 | 2 | 3) => {
    const beside = front[k] + (side[k] - front[k]) * aside;
    return beside + (back[k] - beside) * behind;
  };
  const wide = ring > 2 && off < 90 ? 1 + CORNERS * Math.sin(2 * angle) ** 2 : 1;
  const deep = Math.cos(angle) * (off < 90 ? front[0] : back[0]);
  return {
    x: wide * side[0] * Math.sin(angle),
    y: at(1),
    z: MIDDLE_Z + wide * deep,
    light: at(2),
    seen: at(3),
  };
}

/** `turn` counts how often the picture was seen, and `up` is a share of its height. */
function earth(turn: number, up: number): readonly [number, number] {
  const across = 1 - Math.abs(1 - (turn % 2));
  return spot(EARTH.left + EARTH.wide * across, EARTH.top + EARTH.high * up);
}

/** The earth with the pit in it. */
export function burrow(): THREE.BufferGeometry {
  const mesh = new Mesh();
  const middle = mesh.point(0, 0.1, MIDDLE_Z, earth(0, 1), 0);
  // One more than there are, as the picture does not close in itself there.
  const rings = SIDE.map((_, ring) =>
    Array.from({ length: SPOKES + 1 }, (_, i) => {
      const angle = (2 * Math.PI * i) / SPOKES;
      const { x, y, z, light, seen } = ringAt(ring, angle);
      const like = i % SPOKES;
      const rough = Math.min(1, 0.25 + y) * (ring < 2 || ring > 6 ? 0 : 0.16);
      const out = rough * vary(like, 81 + ring);
      return mesh.point(
        x + out * Math.sin(angle),
        y + rough * vary(like, 91 + ring),
        z + out * Math.cos(angle),
        earth(i / TURNS_AFTER, seen),
        light,
      );
    }),
  );
  rings.forEach((ring, k) => {
    for (let i = 0; i < SPOKES; i++) {
      const [here = 0, next = 0] = [ring[i], ring[i + 1]];
      const [inside, beside] = [rings[k - 1]?.[i], rings[k - 1]?.[i + 1]];
      if (inside === undefined || beside === undefined) mesh.face(middle, here, next);
      else {
        mesh.face(inside, here, next);
        mesh.face(inside, next, beside);
      }
    }
  });
  for (let i = 0; i < STONES; i++) stone(mesh, i);
  return mesh.finish();
}

const STONES = 16;

/** Stones that came out with the earth lie on the outside of the heap. */
function stone(mesh: Mesh, like: number): void {
  const angle = Math.PI + (0.55 + (2 * Math.PI - 1.1) * ((like + 0.5 * hash(like, 101)) / STONES));
  const [from, share] = [5 + (like % 2), hash(like, 103)];
  const [a, b] = [ringAt(from, angle), ringAt(from + 1, angle)];
  const between = (k: "x" | "y" | "z") => a[k] + (b[k] - a[k]) * share;
  const [x, high, z] = [between("x"), between("y") - 0.08, between("z")];
  const size = 0.12 + 0.16 * hash(like, 104);
  const add = (dx: number, dy: number, dz: number, k: number) => {
    const by = size * (1 + 0.35 * vary(like, 110 + k));
    const [u, v] = [
      STONE.left + STONE.side * hash(like, 120 + k),
      STONE.top + STONE.side * hash(like, 130 + k),
    ];
    return mesh.point(x + dx * by * 1.25, high + dy * by, z + dz * by, spot(u, v), 0.6);
  };
  const top = add(0.15, 0.8, 0, 0);
  const ring = [0, 1, 2, 3, 4].map((k) => {
    const turn = (2 * Math.PI * (k + hash(like, 140))) / 5;
    return add(Math.sin(turn), 0.1 + 0.25 * vary(like, 150 + k), Math.cos(turn), k + 1);
  });
  const low = add(0, -0.8, 0, 6);
  ring.forEach((here, k) => {
    const next = ring[(k + 1) % 5] ?? 0;
    mesh.face(top, here, next);
    mesh.face(low, next, here);
  });
}

/** The rubble shows the picture once. Nothing in it is the same on both sides. */
const lying = (x: number, z: number) =>
  earth(0.5 + x / (2 * REACH_M), 0.5 + (z - MIDDLE_Z) / (2 * REACH_M));
const REACH_M = 3.2;

/** What the pit is full of once its roof has come down. */
export function rubble(): THREE.BufferGeometry {
  const mesh = new Mesh();
  const around = 24;
  const rings = [
    [0.8, 1.15],
    [1.6, 0.95],
    [2.3, 0.4],
    [2.7, -0.3],
  ].map(([out = 0, high = 0], ring) =>
    Array.from({ length: around + 1 }, (_, i) => {
      const angle = (2 * Math.PI * i) / around;
      const reach = out * (1 + 0.12 * vary(i % around, 161 + ring));
      const y = high + 0.2 * vary(i % around, 171 + ring);
      const [x, z] = [reach * Math.sin(angle), MIDDLE_Z + reach * Math.cos(angle)];
      return mesh.point(x, y, z, lying(x, z));
    }),
  );
  const middle = mesh.point(0, 1.3, MIDDLE_Z, lying(0, MIDDLE_Z));
  rings.forEach((ring, k) => {
    for (let i = 0; i < around; i++) {
      const [here = 0, next = 0] = [ring[i], ring[i + 1]];
      const [inside, beside] = [rings[k - 1]?.[i], rings[k - 1]?.[i + 1]];
      if (inside === undefined || beside === undefined) mesh.face(middle, here, next);
      else {
        mesh.face(inside, here, next);
        mesh.face(inside, next, beside);
      }
    }
  });
  return mesh.finish();
}

/** A rib from its foot to its tip. It bends outwards first, and then over the middle. */
const TUSK = new THREE.CatmullRomCurve3(
  (
    [
      [-0.12, -1.05],
      [0, -0.45],
      [0.3, 0.6],
      [0.44, 1.65],
      [0.3, 2.65],
      [-0.22, 3.55],
      [-1.05, 4.18],
      [-2, 4.45],
    ] as const
  ).map(([out, high]) => new THREE.Vector3(0, high, out)),
);
const TUSK_THICK = [
  [0, 0.3],
  [0.45, 0.27],
  [0.8, 0.18],
  [1, 0.08],
] as const;
export const tusk = (like: number) => bone(TUSK, TUSK_THICK, [11, 7], like);
