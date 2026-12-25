/**
 * Gives the generated soldier models joints. They come as one closed surface,
 * so this decides for every point which bones carry it.
 *
 * There are two kinds. In the older models the arms are one with what they
 * hold, and turn with it as one piece. The newer ones have free arms, spread
 * out to the sides, and a weapon that hangs in front of them in the model.
 */

import * as THREE from "three";
import { along, Carriers, type Spot, step } from "../joints.ts";

/** The weapon has a bone, and so have the arms if they are one with it. */
export const [PELVIS, TORSO, HEAD, WEAPON, LEFT_LEG, RIGHT_LEG] = [0, 1, 2, 3, 4, 7];
/** Free arms have three each: above the elbow, below it, and the hand. */
export const [LEFT_ARM, RIGHT_ARM] = [10, 13];
const [WITHOUT_ARMS, WITH_ARMS] = [10, 16];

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

interface Reach {
  shoulder: Spot;
  elbow: Spot;
  wrist: Spot;
  fingertips: Spot;
}

export interface Arm extends Reach {
  /** Metres from the shoulder to the elbow, and from there to the wrist. */
  upper: number;
  fore: number;
  upperHome: THREE.Matrix4;
  foreHome: THREE.Matrix4;
  /** Takes the hand from its place in the model to the weapon there. */
  grip: THREE.Matrix4;
}

/** Arms that are not one with the weapon. */
interface Free {
  /** Takes the weapon from its place in the model to the shoulder. */
  hold: THREE.Matrix4;
  left: Arm;
  right: Arm;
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
  free?: Free;
}

/** How many bones it has. */
export const bonesIn = ({ free }: Pick<Rig, "free">): number => (free ? WITH_ARMS : WITHOUT_ARMS);

/** Where a hand holds the weapon, in the coordinates of the model. */
interface Grip {
  wrist: Spot;
  /** Which way the fingers point before they close, and where the palm faces. */
  fingers: Spot;
  palm: Spot;
}

interface Measured extends Omit<Rig, "left" | "right" | "free"> {
  left: Joints;
  right: Joints;
  /** True for points that belong to the weapon or tool. Those above the waist
   * need not be named if the arms are one with it. */
  carried: (x: number, y: number, z: number) => boolean;
  /**
   * For arms that are one with the weapon. They begin at the first z and are
   * free of the chest from the second.
   */
  reach?: readonly [number, number];
  free?: {
    /** The right arm. The left is its mirror image. */
    arm: Reach;
    /** The plates on the shoulders begin at this height, above the arms. */
    plates: number;
    /** The end of the weapon that goes to the shoulder. */
    butt: Spot;
    /**
     * What aiming does to the back and the weapon. The weapon is held so that it
     * then points straight ahead.
     */
    aiming: { bend: number; twist: number; raise: number; across: number };
    left: Grip;
    right: Grip;
  };
}

/** Measured on the models, in their own coordinates: metres, facing -z. */
const MEASURED: Record<string, Measured> = {
  rifleman: {
    middle: [0, 1.02, 0],
    waist: [0, 1.15, 0],
    neck: [0, 1.76, 0.034],
    shoulder: [0.19, 1.56, -0.08],
    muzzle: [0.01, 1.08, -1.78],
    left: {
      hip: [-0.145, 1.02, 0],
      knee: [-0.18, 0.56, 0],
      ankle: [-0.213, 0.19, 0.078],
      toes: -0.15,
    },
    right: {
      hip: [0.145, 1.02, 0],
      knee: [0.18, 0.56, 0],
      ankle: [0.213, 0.19, 0.078],
      toes: 0.15,
    },
    carried: (_x, _y, z) => z < -0.7,
    free: {
      arm: {
        shoulder: [0.235, 1.65, 0.04],
        elbow: [0.56, 1.63, 0.06],
        wrist: [0.885, 1.615, -0.085],
        fingertips: [1.07, 1.585, -0.112],
      },
      plates: 1.69,
      butt: [0.01, 1.05, -1],
      aiming: { bend: 0.14, twist: 0.5, raise: 0.55, across: 0.35 },
      left: { wrist: [-0.05, 0.95, -1.54], fingers: [0.45, 0.1, -0.9], palm: [0, 1, 0] },
      right: { wrist: [0.05, 0.95, -1.4], fingers: [-0.15, -0.25, -1], palm: [-1, 0, 0.15] },
    },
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

/** Where the legs part. Below this every point belongs to one leg only. */
const CROTCH = 0.86;

/** Adds the bones to the geometry, and returns the joints once it is centred. */
export function giveJoints(name: string, geometry: THREE.BufferGeometry): Rig {
  const rig = MEASURED[name];
  if (!rig) throw new Error(`no joints measured for ${name}`);
  if (rig.free) {
    closeHands(geometry, rig.free.arm);
    pressPlates(geometry, rig.free);
  }
  const at = geometry.getAttribute("position");
  const faces = Array.from(geometry.getIndex()?.array ?? []);
  const carriers = new Carriers(at.count);
  const legs = legOf(rig, at, faces);

  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const held = (rig.free || y < 1.02) && rig.carried(x, y, z);
    const side = legs[i] === 1 ? rig.right : rig.left;
    const bone = legs[i] === 1 ? RIGHT_LEG : LEFT_LEG;
    const add = (to: number, amount: number) => carriers.add(to, amount);

    const leg = held ? 0 : 1 - step(rig.left.hip[1] - 0.08, rig.left.hip[1] + 0.1, y);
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
    const chest = held ? 1 : step(rig.waist[1] - 0.08, rig.waist[1] + 0.17, y);
    const head = held ? 0 : headOf(rig, x, y, z);
    if (rig.free && !held) {
      const { shoulder, elbow, wrist } = rig.free.arm;
      const [out, limb] = [Math.abs(x), x > 0 ? RIGHT_ARM : LEFT_ARM];
      // The armpit stays with the chest.
      const arm = step(shoulder[0] - 0.05, shoulder[0] + 0.1, out) * step(1.42, 1.55, y);
      const fore = step(elbow[0] - 0.06, elbow[0] + 0.06, out);
      const hand = step(wrist[0] - 0.03, wrist[0] + 0.03, out);
      add(limb, upper * arm * (1 - fore));
      add(limb + 1, upper * arm * fore * (1 - hand));
      add(limb + 2, upper * arm * hand);
      add(PELVIS, upper * (1 - chest) * (1 - arm));
      add(TORSO, upper * chest * (1 - head) * (1 - arm));
      add(HEAD, upper * chest * head * (1 - arm));
    } else {
      const [begins, ends] = rig.reach ?? [0, 0];
      const reach = held ? 1 : step(begins, ends, z) * step(0.98, 1.05, y);
      const arms = held ? 1 : reach * (1 - head) * (1 - step(1.62, 1.72, y));
      add(PELVIS, upper * (1 - chest) * (1 - arms));
      add(TORSO, upper * chest * (1 - head) * (1 - arms));
      add(HEAD, upper * chest * head);
      add(WEAPON, upper * arms);
    }
    carriers.finish(i);
  }

  // Where the weapon touches a leg, or the legs each other, the surface runs
  // from one to the other. It would stretch into a flap once they move apart.
  const limb = (i: number) => {
    const bone = carriers.main(i, 0.75) ?? PELVIS;
    if (bone === WEAPON) return 1;
    return bone >= LEFT_ARM || bone < LEFT_LEG ? 0 : bone >= RIGHT_LEG ? 2 : 3;
  };
  const kept: number[] = [];
  for (let t = 0; t < faces.length; t += 3) {
    const corners = faces.slice(t, t + 3);
    const limbs = new Set(corners.map(limb).filter((l) => l > 0));
    if (limbs.size < 2) kept.push(...corners);
  }
  geometry.setIndex(kept);
  carriers.attach(geometry);
  return centred(rig, geometry);
}

/** How much of a point the head carries. */
function headOf({ neck, free }: Measured, x: number, y: number, z: number): number {
  // Without a hood or a pack in the way, the straps on the shoulders are close.
  if (free) return step(neck[1] - 0.03, neck[1] + 0.05, y) * (1 - step(0.145, 0.19, Math.abs(x)));
  const off = Math.hypot(x - neck[0], z - neck[2]);
  return step(neck[1] - 0.05, neck[1] + 0.07, y) * (1 - step(0.27, 0.33, off));
}

/** The palms of spread arms face down. */
const DOWN = new THREE.Vector3(0, -1, 0);
/** Fingers bend from here on, in metres from the wrist, around something so thick. */
const [KNUCKLES_M, HANDLE_M] = [0.075, 0.04];

/** Where a hand is: along the fingers, and with the palm to the y axis. */
function handAt(wrist: THREE.Vector3, fingers: THREE.Vector3, palm: THREE.Vector3): THREE.Matrix4 {
  return along(new THREE.Matrix4(), wrist, fingers.clone().add(wrist), palm);
}

const mirrored = ([x, y, z]: Spot): Spot => [-x, y, z];

/** The hands of the model are open. This bends the fingers around a handle. */
function closeHands(geometry: THREE.BufferGeometry, right: Reach): void {
  const at = geometry.getAttribute("position");
  const normals = geometry.getAttribute("normal");
  const [point, normal] = [new THREE.Vector3(), new THREE.Vector3()];
  for (const side of [1, -1]) {
    const spot = (s: Spot) => new THREE.Vector3(...(side > 0 ? s : mirrored(s)));
    const [wrist, tips] = [spot(right.wrist), spot(right.fingertips)];
    const home = handAt(wrist, tips.sub(wrist), DOWN);
    const back = home.clone().invert();
    for (let i = 0; i < at.count; i++) {
      if (at.getX(i) * side < right.wrist[0]) continue;
      point.fromBufferAttribute(at, i).applyMatrix4(back);
      const angle = Math.max(0, point.x - KNUCKLES_M) / HANDLE_M;
      if (angle === 0) continue;
      const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
      const inside = HANDLE_M - point.y;
      point.set(KNUCKLES_M + inside * sin, HANDLE_M - inside * cos, point.z);
      at.setXYZ(i, ...point.applyMatrix4(home).toArray());
      if (!normals) continue;
      normal.fromBufferAttribute(normals, i).transformDirection(back);
      normal.set(normal.x * cos - normal.y * sin, normal.x * sin + normal.y * cos, normal.z);
      normals.setXYZ(i, ...normal.transformDirection(home).toArray());
    }
  }
}

const PRESSED_M = 0.035;

/** Plates that lie on spread arms would stand off from arms that hang down. */
function pressPlates(
  geometry: THREE.BufferGeometry,
  { arm, plates }: NonNullable<Measured["free"]>,
): void {
  const at = geometry.getAttribute("position");
  for (let i = 0; i < at.count; i++) {
    const [out, y] = [Math.abs(at.getX(i)), at.getY(i)];
    if (out > arm.elbow[0]) continue;
    const plate =
      step(plates, plates + 0.02, y) * step(arm.shoulder[0], arm.shoulder[0] + 0.08, out);
    at.setY(i, y - PRESSED_M * plate);
  }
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
    ...(rig.free && { free: freeArms(rig.free, move(rig.shoulder), move) }),
  };
}

function freeArms(
  { arm, butt, aiming, left, right }: NonNullable<Measured["free"]>,
  shoulder: Spot,
  move: (spot: Spot) => Spot,
): Free {
  const matrix = () => new THREE.Matrix4();
  const hold = matrix()
    .makeTranslation(...shoulder)
    .multiply(matrix().makeRotationY(aiming.across))
    .multiply(matrix().makeRotationX(aiming.bend - aiming.raise))
    .multiply(matrix().makeRotationY(aiming.twist))
    .multiply(
      matrix()
        .makeTranslation(...move(butt))
        .invert(),
    );
  const mirror: Reach = {
    shoulder: mirrored(arm.shoulder),
    elbow: mirrored(arm.elbow),
    wrist: mirrored(arm.wrist),
    fingertips: mirrored(arm.fingertips),
  };
  return { hold, left: armFrom(mirror, left, move), right: armFrom(arm, right, move) };
}

function armFrom(reach: Reach, grip: Grip, move: (spot: Spot) => Spot): Arm {
  const vector = (spot: Spot) => new THREE.Vector3(...spot);
  const [shoulder, elbow, wrist, fingertips] = [
    move(reach.shoulder),
    move(reach.elbow),
    move(reach.wrist),
    move(reach.fingertips),
  ];
  const [a, b, c] = [vector(shoulder), vector(elbow), vector(wrist)];
  // Of a spread arm, the elbow points backwards.
  const axis = new THREE.Vector3()
    .subVectors(c, a)
    .cross(new THREE.Vector3(0, 0, 1))
    .normalize();
  const home = handAt(c, vector(fingertips).sub(c), DOWN);
  return {
    shoulder,
    elbow,
    wrist,
    fingertips,
    upper: a.distanceTo(b),
    fore: b.distanceTo(c),
    upperHome: along(new THREE.Matrix4(), a, b, axis).invert(),
    foreHome: along(new THREE.Matrix4(), b, c, axis).invert(),
    grip: handAt(vector(move(grip.wrist)), vector(grip.fingers), vector(grip.palm)).multiply(
      home.invert(),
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
