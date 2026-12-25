/**
 * Gives the generated soldier models joints. They come as one closed surface,
 * so this decides for every point which bones carry it.
 */

import * as THREE from "three";

export const BONES = 10;
export const [PELVIS, TORSO, HEAD, ARMS, LEFT_LEG, RIGHT_LEG] = [0, 1, 2, 3, 4, 7];

export type Spot = readonly [x: number, y: number, z: number];

interface Joints {
  hip: Spot;
  knee: Spot;
  ankle: Spot;
  /** Which way the foot points in the model, in radians to the right. */
  toes: number;
}

export interface Leg extends Joints {
  /** Metres from the hip to the knee, and from there to the ankle. */
  thigh: number;
  shin: number;
  /** Bring a bone from its place in the model to the origin, along the x axis. */
  thighHome: THREE.Matrix4;
  shinHome: THREE.Matrix4;
}

export interface Rig {
  /** Between the hips. The body turns about this, and it stands over the origin. */
  middle: Spot;
  waist: Spot;
  neck: Spot;
  /** What the arms and the weapon turn about. */
  shoulder: Spot;
  /** Where shots come out, unless they carry nothing that looks like a gun. */
  muzzle?: Spot;
  left: Leg;
  right: Leg;
}

interface Measured extends Omit<Rig, "left" | "right"> {
  left: Joints;
  right: Joints;
  /** True for points below the waist that belong to the weapon or tool. */
  carried: (x: number, y: number, z: number) => boolean;
  /** The arms begin at the first z and are free of the chest from the second. */
  reach: readonly [number, number];
}

/** Measured on the models, in their own coordinates: metres, facing -z. */
const MEASURED: Record<string, Measured> = {
  rifleman: {
    middle: [0, 0.98, 0.13],
    waist: [0, 1.08, 0.13],
    neck: [0, 1.68, 0.12],
    shoulder: [0.24, 1.48, 0.02],
    muzzle: [-0.36, 1.12, -0.68],
    left: {
      hip: [-0.17, 0.98, 0.04],
      knee: [-0.2, 0.57, -0.03],
      ankle: [-0.25, 0.19, 0.04],
      toes: -0.35,
    },
    right: {
      hip: [0.17, 0.98, 0.22],
      knee: [0.13, 0.57, 0.35],
      ankle: [0.15, 0.19, 0.46],
      toes: 0.7,
    },
    carried: (_x, y, z) => y > 0.7 && z < -0.22,
    reach: [-0.02, -0.22],
  },
  engineer: {
    middle: [0.15, 0.98, -0.04],
    waist: [0.15, 1.08, -0.04],
    neck: [0.14, 1.68, -0.08],
    shoulder: [0.4, 1.45, -0.1],
    left: {
      hip: [-0.04, 0.98, -0.06],
      knee: [-0.07, 0.57, -0.11],
      ankle: [-0.13, 0.19, -0.04],
      toes: -0.4,
    },
    right: {
      hip: [0.34, 0.98, -0.03],
      knee: [0.38, 0.57, -0.06],
      ankle: [0.41, 0.19, 0],
      toes: 0.4,
    },
    carried: (x) => x < -0.33,
    reach: [-0.16, -0.32],
  },
  gunner: {
    middle: [0.3, 0.98, 0.29],
    waist: [0.3, 1.08, 0.29],
    neck: [0.28, 1.7, 0.28],
    shoulder: [0.6, 1.4, 0.15],
    muzzle: [-0.8, 1.04, -0.71],
    left: {
      hip: [0.1, 0.98, 0.3],
      knee: [0.05, 0.57, 0.28],
      ankle: [-0.02, 0.19, 0.32],
      toes: -0.4,
    },
    right: {
      hip: [0.5, 0.98, 0.27],
      knee: [0.53, 0.57, 0.31],
      ankle: [0.61, 0.19, 0.34],
      toes: 0.4,
    },
    carried: (_x, _y, z) => z < 0,
    reach: [0.12, -0.1],
  },
  mortar: {
    middle: [-0.01, 0.98, 0.1],
    waist: [-0.01, 1.08, 0.1],
    neck: [0, 1.68, 0.12],
    shoulder: [0.16, 1.4, -0.1],
    muzzle: [0.14, 1.9, -0.22],
    left: {
      hip: [-0.2, 0.98, 0.05],
      knee: [-0.21, 0.57, 0.1],
      ankle: [-0.27, 0.19, 0.14],
      toes: -0.3,
    },
    right: {
      hip: [0.17, 0.98, 0.13],
      knee: [0.16, 0.57, 0.12],
      ankle: [0.17, 0.19, 0.15],
      toes: 0.2,
    },
    carried: (x, y, z) => z < -0.17 || (y < 0.12 && Math.hypot(x - 0.17, z + 0.3) < 0.2),
    reach: [-0.08, -0.22],
  },
};

const step = (from: number, to: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Where the legs part. Below this every point belongs to one leg only. */
const CROTCH = 0.86;

/** Adds the bones to the geometry, and returns the joints once it is centred. */
export function giveJoints(name: string, geometry: THREE.BufferGeometry): Rig {
  const rig = MEASURED[name];
  if (!rig) throw new Error(`no joints measured for ${name}`);
  const at = geometry.getAttribute("position");
  const faces = Array.from(geometry.getIndex()?.array ?? []);
  const ids = new Float32Array(at.count * 4);
  const shares = new Float32Array(at.count * 4);
  const legs = legOf(rig, at, faces);

  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const held = y < 1.02 && rig.carried(x, y, z);
    const side = legs[i] === 1 ? rig.right : rig.left;
    const bone = legs[i] === 1 ? RIGHT_LEG : LEFT_LEG;
    const share = new Map<number, number>();
    const add = (to: number, amount: number) => share.set(to, (share.get(to) ?? 0) + amount);

    const leg = held ? 0 : 1 - step(0.9, 1.08, y);
    const shin = 1 - step(side.knee[1] - 0.09, side.knee[1] + 0.09, y);
    const foot = 1 - step(side.ankle[1] - 0.04, side.ankle[1] + 0.05, y);
    // In the middle of the trousers both legs pull the same.
    const across = y < CROTCH ? 1 : 0.5 + 0.5 * step(0, 0.12, Math.abs(x - rig.middle[0]));
    const other = bone === LEFT_LEG ? RIGHT_LEG : LEFT_LEG;
    add(bone, leg * (1 - shin) * across);
    add(other, leg * (1 - shin) * (1 - across));
    add(bone + 1, leg * shin * (1 - foot));
    add(bone + 2, leg * shin * foot);

    const upper = 1 - leg;
    const chest = held ? 1 : step(1.0, 1.25, y);
    const reach = held ? 1 : step(rig.reach[0], rig.reach[1], z) * step(0.98, 1.05, y);
    const off = Math.hypot(x - rig.neck[0], z - rig.neck[2]);
    const head = step(rig.neck[1] - 0.05, rig.neck[1] + 0.07, y) * (1 - step(0.27, 0.33, off));
    const arms = held ? 1 : reach * (1 - head) * (1 - step(1.62, 1.72, y));
    add(PELVIS, upper * (1 - chest) * (1 - arms));
    add(TORSO, upper * chest * (1 - head) * (1 - arms));
    add(HEAD, upper * chest * head);
    add(ARMS, upper * arms);

    const most = [...share].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = most.reduce((total, [, amount]) => total + amount, 0);
    most.forEach(([to, amount], k) => {
      ids[i * 4 + k] = to;
      shares[i * 4 + k] = amount / sum;
    });
  }

  // Where the weapon touches a leg, or the legs each other, the surface runs
  // from one to the other. It would stretch into a flap once they move apart.
  const limb = (i: number) => {
    if ((shares[i * 4] ?? 0) < 0.75) return 0;
    const bone = ids[i * 4] ?? 0;
    return bone === ARMS ? 1 : bone >= RIGHT_LEG ? 2 : bone >= LEFT_LEG ? 3 : 0;
  };
  const kept: number[] = [];
  for (let t = 0; t < faces.length; t += 3) {
    const corners = faces.slice(t, t + 3);
    const limbs = new Set(corners.map(limb).filter((l) => l > 0));
    if (limbs.size < 2) kept.push(...corners);
  }
  geometry.setIndex(kept);
  geometry.setAttribute("boneIds", new THREE.BufferAttribute(ids, 4));
  geometry.setAttribute("boneShares", new THREE.BufferAttribute(shares, 4));
  return centred(rig, geometry);
}

/** 1 for points of the right leg and 0 for the left, found along the surface. */
function legOf(
  rig: Measured,
  at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  faces: number[],
): Uint8Array {
  const welded = new Map<string, number>();
  const spot = Array.from({ length: at.count }, (_, i) => {
    const key = [at.getX(i), at.getY(i), at.getZ(i)].map((v) => v.toFixed(3)).join();
    if (!welded.has(key)) welded.set(key, i);
    return welded.get(key) ?? i;
  });
  const up = Array.from({ length: at.count }, (_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while (up[root] !== root) root = up[root] ?? root;
    up[i] = root;
    return root;
  };
  const isLeg = (i: number) =>
    at.getY(i) < CROTCH && !rig.carried(at.getX(i), at.getY(i), at.getZ(i));
  for (let t = 0; t < faces.length; t += 3) {
    const [a = 0, b = 0, c = 0] = faces.slice(t, t + 3).map((i) => spot[i] ?? 0);
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      if (isLeg(p) && isLeg(q)) up[find(p)] = find(q);
    }
  }
  const away = (i: number, leg: Joints) => {
    const [upper, lower] = at.getY(i) > leg.knee[1] ? [leg.hip, leg.knee] : [leg.knee, leg.ankle];
    const t = Math.min(1, Math.max(0, (upper[1] - at.getY(i)) / (upper[1] - lower[1])));
    return Math.hypot(
      at.getX(i) - upper[0] - (lower[0] - upper[0]) * t,
      at.getZ(i) - upper[2] - (lower[2] - upper[2]) * t,
    );
  };
  const rightward = (i: number) => away(i, rig.left) - away(i, rig.right);
  /** Per piece of surface: which leg it is closer to, and whether it has both feet. */
  const pieces = new Map<number, { sum: number; left: boolean; right: boolean }>();
  for (let i = 0; i < at.count; i++) {
    if (!isLeg(i)) continue;
    const root = find(spot[i] ?? i);
    const piece = pieces.get(root) ?? { sum: 0, left: false, right: false };
    piece.sum += rightward(i);
    if (at.getY(i) < rig.left.ankle[1]) piece[rightward(i) > 0 ? "right" : "left"] = true;
    pieces.set(root, piece);
  }
  return Uint8Array.from({ length: at.count }, (_, i) => {
    if (!isLeg(i)) return at.getX(i) > rig.middle[0] ? 1 : 0;
    const { sum = 0, left, right } = pieces.get(find(spot[i] ?? i)) ?? {};
    // Trousers that touch make one piece of both legs.
    return (left && right ? rightward(i) : sum) > 0 ? 1 : 0;
  });
}

function centred(rig: Measured, geometry: THREE.BufferGeometry): Rig {
  const [dx, , dz] = rig.middle;
  geometry.translate(-dx, 0, -dz);
  const move = ([x, y, z]: Spot): Spot => [x - dx, y, z - dz];
  return {
    middle: move(rig.middle),
    waist: move(rig.waist),
    neck: move(rig.neck),
    shoulder: move(rig.shoulder),
    ...(rig.muzzle && { muzzle: move(rig.muzzle) }),
    left: legFrom(move(rig.left.hip), move(rig.left.knee), move(rig.left.ankle), rig.left.toes),
    right: legFrom(
      move(rig.right.hip),
      move(rig.right.knee),
      move(rig.right.ankle),
      rig.right.toes,
    ),
  };
}

function legFrom(hip: Spot, knee: Spot, ankle: Spot, toes: number): Leg {
  const [a, b, c] = [hip, knee, ankle].map((spot) => new THREE.Vector3(...spot)) as [
    THREE.Vector3,
    THREE.Vector3,
    THREE.Vector3,
  ];
  // The knee bends about an axis square to the leg and to where it points.
  const ahead = new THREE.Vector3(Math.sin(toes) * 0.5, 0, -1);
  const axis = new THREE.Vector3().subVectors(c, a).cross(ahead).normalize();
  return {
    hip,
    knee,
    ankle,
    toes,
    thigh: a.distanceTo(b),
    shin: b.distanceTo(c),
    thighHome: along(new THREE.Matrix4(), a, b, axis).invert(),
    shinHome: along(new THREE.Matrix4(), b, c, axis).invert(),
  };
}

const [ahead, sideways, square] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/** Puts a bone that lies along the x axis between two joints. */
export function along(
  out: THREE.Matrix4,
  from: THREE.Vector3,
  to: THREE.Vector3,
  axis: THREE.Vector3,
): THREE.Matrix4 {
  ahead.subVectors(to, from).normalize();
  sideways.copy(axis).addScaledVector(ahead, -axis.dot(ahead)).normalize();
  square.crossVectors(ahead, sideways);
  return out.makeBasis(ahead, sideways, square).setPosition(from);
}
