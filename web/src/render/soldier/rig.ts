/**
 * Gives the generated soldier models joints. The body comes as one closed
 * surface, so this decides for every point which bones carry it. Its arms are
 * spread out to the sides. What it carries hangs in front of it in the model:
 * first the weapon, and then a tool if there is one.
 */

import * as THREE from "three";
import { along, Carriers, piecesOf, type Spot, step } from "../joints.ts";

export const [PELVIS, TORSO, HEAD, WEAPON, LEFT_LEG, RIGHT_LEG] = [0, 1, 2, 3, 4, 7];
/**
 * Arms have three each: above the elbow, below it, and the hand. The last bone
 * is the tool of those who have one, or the legs of the gun.
 */
export const [LEFT_ARM, RIGHT_ARM, TOOL] = [10, 13, 16];
/** Of a gun with legs, if they turn. */
export const BARRELS = 17;

/** `prepare-model.ts` hangs the weapon and the tool this far ahead. */
const [WEAPON_AHEAD_M, TOOL_AHEAD_M] = [0.9, 2.4];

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
  /** Take the hand from its place in the model to where it hangs beside the
   * body, and to the side of the helmet. */
  hanging: THREE.Matrix4;
  covering: THREE.Matrix4;
  /** Takes the wrist to the origin, with the fingers up and the palm ahead. */
  throwing: THREE.Matrix4;
}

/** Something to carry, and what takes it from its place in the model to... */
export interface Item {
  /** ...the hands. */
  hold: THREE.Matrix4;
  /** ...the back, while they hold something else. */
  stow: THREE.Matrix4;
  /** These take a hand from its place in the model to the item there. */
  left: THREE.Matrix4;
  right: THREE.Matrix4;
}

export interface Rig {
  /** Between the hips. The body turns about this, and it stands over the origin. */
  middle: Spot;
  waist: Spot;
  neck: Spot;
  /** What the weapon turns about. */
  shoulder: Spot;
  /** Where shots come out. */
  muzzle: Spot;
  leftLeg: Leg;
  rightLeg: Leg;
  leftArm: Arm;
  rightArm: Arm;
  weapon: Item;
  tool?: Item;
  /**
   * For a weapon that stands on the ground: takes it from its place in the model
   * to the origin, and from there it goes this far ahead of the middle and to the
   * right. Only the right hand holds it there.
   */
  stands?: {
    /** The middle of what it stands on. */
    base: Spot;
    home: THREE.Matrix4;
    ahead: number;
    aside: number;
    right: THREE.Matrix4;
  };
  /** How much further to its side each foot goes than those of others, as they are wide. */
  astride: number;
  /** For a gun with legs: what they turn about, and the middle between their feet. */
  bipod?: { hinge: Spot; feet: Spot };
  /** For one with barrels that turn: the middle between them, at their back end. */
  barrels?: Spot;
  /** For one with a shield: corners that may stand on the ground, but do not go into it. */
  keel?: readonly Spot[];
}

/** How many bones it has. */
export const bonesIn = ({ tool, bipod, barrels }: Rig): number =>
  barrels ? BARRELS + 1 : tool || bipod ? TOOL + 1 : TOOL;

/** Where a hand holds an item, in the coordinates of the model. */
interface Grip {
  wrist: Spot;
  /** Which way the fingers point before they close, and where the palm faces. */
  fingers: Spot;
  palm: Spot;
}

/** Where something is on the body. Down, to the right and rolling right are positive. */
interface Place {
  at: Spot;
  pitch: number;
  yaw: number;
  roll: number;
}

interface Carried {
  /** The point of it that goes to its place on the body. */
  end: Spot;
  left: Grip;
  right: Grip;
  stow?: Place;
}

interface Measured {
  middle: Spot;
  waist: Spot;
  neck: Spot;
  shoulder: Spot;
  muzzle: Spot;
  /** Of the right side. The left is its mirror image. */
  leg: Joints;
  arm: Reach;
  /** What is on the back begins here. It goes along with the chest. */
  packFrom: number;
  /**
   * Of a frame over the shoulders: what is higher than this goes along with the
   * chest, and with the arms from this far out.
   */
  frame?: { above: number; out: number };
  /** Loose pieces that are nowhere lower than this go along with the chest. */
  overhead?: number;
  /** See `Rig`. */
  astride?: number;
  /**
   * What aiming does to the back and the weapon. The weapon is held so that it
   * then points straight ahead. Or else, how it is carried.
   */
  aiming: { bend: number; twist: number; raise: number; across: number } | Place;
  weapon: Carried;
  tool?: Carried & { hold: Place };
  stands?: { base: Spot; ahead: number; aside: number; right: Grip };
  bipod?: { hinge: Spot; feet: Spot };
  /** What is ahead of this turns about it. */
  barrels?: Spot;
  keel?: readonly Spot[];
}

/** All of them are built alike. Those with a pack stand `back` in the model by so much. */
function body(back: number): Pick<Measured, "middle" | "waist" | "neck" | "leg"> {
  return {
    middle: [0, 1.02, back],
    waist: [0, 1.15, back],
    neck: [0, 1.76, back + 0.034],
    leg: {
      hip: [0.145, 1.02, back],
      knee: [0.18, 0.56, back],
      ankle: [0.213, 0.19, back + 0.078],
      toes: 0.15,
    },
  };
}

const RIFLE: Carried = {
  end: [0.01, 1.05, -1],
  left: { wrist: [-0.05, 0.95, -1.54], fingers: [0.45, 0.1, -0.9], palm: [0, 1, 0] },
  right: { wrist: [0.05, 0.95, -1.4], fingers: [-0.15, -0.25, -1], palm: [-1, 0, 0.15] },
};
const RIFLE_MUZZLE: Spot = [0.01, 1.08, -1.78];
/** The back turns more than the weapon does, which brings the left hand closer. */
const FROM_THE_SHOULDER = { bend: 0.14, twist: 0.5, raise: 0.55, across: 0.35 };

const ENGINEER = {
  ...body(-0.14),
  arm: {
    shoulder: [0.235, 1.63, -0.06],
    elbow: [0.56, 1.6, -0.045],
    wrist: [0.885, 1.6, -0.17],
    fingertips: [1.07, 1.56, -0.18],
  },
  packFrom: 0.09,
  tool: {
    // The bar across the handle. The hollow side of the blade is to the right.
    end: [0, 1.02, -2.53],
    left: { wrist: [-0.045, 1.09, -2.82], fingers: [0, -0.6, -0.8], palm: [1, 0, 0] },
    right: { wrist: [0.055, 1.02, -2.45], fingers: [-0.3, 0, -1], palm: [-1, 0, -0.2] },
    hold: { at: [0.17, 1.2, -0.5], pitch: 0.8, yaw: -0.3, roll: -Math.PI / 2 },
    // Behind the bag, with the blade down.
    stow: { at: [0.02, 1.78, 0.36], pitch: Math.PI / 2, yaw: 0, roll: -Math.PI / 2 },
  },
} satisfies Partial<Measured>;

const RIFLEMAN = {
  ...body(0),
  arm: {
    shoulder: [0.235, 1.65, 0.04],
    elbow: [0.56, 1.63, 0.06],
    wrist: [0.885, 1.615, -0.085],
    fingertips: [1.07, 1.585, -0.112],
  },
  // Nothing is.
  packFrom: 1,
} satisfies Partial<Measured>;

/** The middle of the minigun. The chute on its right side moves it off the middle of the item. */
const MINIGUN_X = -0.0855;

const WITH_RIFLE: Measured = {
  ...RIFLEMAN,
  shoulder: [0.19, 1.56, -0.08],
  muzzle: RIFLE_MUZZLE,
  aiming: FROM_THE_SHOULDER,
  weapon: RIFLE,
};
const WITH_SPADE: Measured = {
  ...ENGINEER,
  shoulder: [0.19, 1.56, -0.22],
  muzzle: RIFLE_MUZZLE,
  aiming: FROM_THE_SHOULDER,
  weapon: {
    ...RIFLE,
    stow: { at: [-0.3, 1.62, 0.16], pitch: Math.PI / 2, yaw: 0, roll: Math.PI / 2 },
  },
};

/** Measured on the models, in their own coordinates: metres, facing -z. */
const MEASURED: Record<string, Measured> = {
  rifleman: WITH_RIFLE,
  engineer: WITH_SPADE,
  hand: {
    middle: [0, 1.02, -0.04],
    waist: [0, 1.15, -0.04],
    neck: [0, 1.74, -0.05],
    leg: {
      hip: [0.165, 1.02, -0.04],
      knee: [0.22, 0.57, -0.04],
      ankle: [0.27, 0.17, -0.025],
      toes: 0.4,
    },
    arm: {
      shoulder: [0.25, 1.66, 0],
      elbow: [0.6, 1.66, -0.01],
      wrist: [0.94, 1.65, 0.03],
      fingertips: [1.149, 1.64, 0.035],
    },
    packFrom: 0.2,
    frame: { above: 1.77, out: 0.46 },
    astride: 0.06,
    // Below the shoulder, with one hand on the handle on top.
    shoulder: [0.21, 1.55, -0.12],
    muzzle: [0, 1.1, -2.2],
    aiming: { bend: 0.14, twist: 0.45, raise: 0.3, across: 0.3 },
    weapon: {
      end: [0, 1.08, -1],
      left: { wrist: [-0.1, 1.3, -1.36], fingers: [1, 0, -0.1], palm: [0, -1, 0] },
      right: { wrist: [0.05, 0.95, -1.02], fingers: [-0.15, -0.25, -1], palm: [-1, 0, 0.15] },
    },
  },
  driller: {
    middle: [0, 1.02, -0.06],
    waist: [0, 1.15, -0.05],
    neck: [0, 1.74, -0.05],
    leg: {
      hip: [0.175, 1.02, -0.06],
      knee: [0.275, 0.56, -0.08],
      ankle: [0.33, 0.17, -0.08],
      toes: 0.35,
    },
    arm: {
      shoulder: [0.25, 1.67, 0.06],
      elbow: [0.58, 1.685, 0.07],
      wrist: [0.92, 1.75, -0.06],
      fingertips: [1.12, 1.805, -0.145],
    },
    packFrom: 0.2,
    // In front of the belly, so that the shield is ahead of all of him.
    shoulder: [0.17, 1.22, -0.33],
    muzzle: [0, 1.12, -2.63],
    aiming: { bend: 0.14, twist: 0.4, raise: 0.12, across: 0.24 },
    weapon: {
      end: [0, 1.12, -1],
      left: { wrist: [-0.25, 1.16, -1.16], fingers: [0, 0, -1], palm: [0, -1, 0] },
      right: { wrist: [0.045, 1.13, -0.86], fingers: [-0.1, -0.1, -1], palm: [-1, 0, 0.1] },
    },
    barrels: [0, 1.12, -1.95],
    keel: [
      [-0.46, 0.72, -1.74],
      [0.3, 0.72, -1.74],
      [-0.46, 1.68, -1.74],
      [0.3, 1.68, -1.74],
      // The head of the drill, however far it is turned.
      ...Array.from({ length: 8 }, (_, i): Spot => {
        const turn = (i * Math.PI) / 4;
        return [0.27 * Math.sin(turn), 1.12 + 0.27 * Math.cos(turn), -2.6];
      }),
    ],
  },
  rigger: {
    middle: [0, 1.02, -0.1],
    waist: [0, 1.15, -0.09],
    neck: [0, 1.72, -0.08],
    leg: {
      hip: [0.15, 1.02, -0.1],
      knee: [0.235, 0.55, -0.13],
      ankle: [0.285, 0.17, -0.09],
      toes: 0.25,
    },
    arm: {
      shoulder: [0.25, 1.66, 0.02],
      elbow: [0.57, 1.63, 0.02],
      wrist: [0.9, 1.66, -0.04],
      fingertips: [1.12, 1.675, -0.05],
    },
    packFrom: 0.15,
    overhead: 2.15,
    shoulder: [0.2, 1.54, -0.2],
    muzzle: [0, 1.12, -1.85],
    aiming: FROM_THE_SHOULDER,
    weapon: {
      end: [0, 1.12, -1],
      left: { wrist: [-0.05, 1.02, -1.46], fingers: [0.45, 0.1, -0.9], palm: [0, 1, 0] },
      right: { wrist: [0.045, 0.9, -1.03], fingers: [-0.15, -0.25, -1], palm: [-1, 0, 0.15] },
      stow: { at: [-0.3, 1.62, 0.2], pitch: Math.PI / 2, yaw: 0, roll: Math.PI / 2 },
    },
    tool: {
      ...ENGINEER.tool,
      // Beside the bottle.
      stow: { at: [-0.24, 1.78, 0.32], pitch: Math.PI / 2, yaw: 0, roll: -Math.PI / 2 },
    },
  },
  launcher: {
    ...ENGINEER,
    // On top of the shoulder, beside the head.
    shoulder: [0.31, 1.72, -0.12],
    muzzle: [0, 1.14, -2.15],
    aiming: { bend: 0.14, twist: 0.12, raise: 0.05, across: 0.05 },
    weapon: {
      end: [0, 1.02, -1.12],
      left: { wrist: [-0.06, 0.96, -1.53], fingers: [0.45, 0.1, -0.9], palm: [0, 1, 0] },
      right: { wrist: [0.05, 0.88, -1.28], fingers: [-0.15, -0.1, -1], palm: [-1, 0, 0.15] },
      stow: { at: [-0.36, 1.86, 0.1], pitch: Math.PI / 2, yaw: 0, roll: 0 },
    },
  },
  /** The body of the rifleman, as whoever takes the gun over looks the same. */
  minigunner: {
    ...RIFLEMAN,
    // From the hip, as it is heavy.
    shoulder: [0.21, 1.44, -0.095],
    muzzle: [MINIGUN_X, 1.089, -2.46],
    aiming: { bend: 0.14, twist: 0.45, raise: 0.3, across: 0.3 },
    weapon: {
      end: [MINIGUN_X, 1.04, -1],
      left: { wrist: [-0.13, 0.94, -1.53], fingers: [0.45, 0.1, -0.9], palm: [0, 1, 0] },
      right: { wrist: [-0.045, 0.9, -1.32], fingers: [-0.15, -0.25, -1], palm: [-1, 0, 0.15] },
    },
    bipod: { hinge: [MINIGUN_X, 0.975, -1.914], feet: [MINIGUN_X, 0.737, -1.934] },
    barrels: [MINIGUN_X, 1.089, -1.92],
  },
  mortar: {
    ...body(-0.12),
    shoulder: [0.25, 1.5, -0.2],
    muzzle: [0, 1.49, -2.2],
    arm: {
      shoulder: [0.235, 1.65, -0.045],
      elbow: [0.56, 1.61, -0.018],
      wrist: [0.885, 1.615, -0.09],
      fingertips: [1.07, 1.585, -0.085],
    },
    packFrom: 0.1,
    // The tube goes over the right shoulder, and the plate is in front of the belly.
    aiming: { at: [0.27, 1, -0.9], pitch: 0, yaw: Math.PI, roll: 0 },
    weapon: {
      end: [0, 0.53, -1.37],
      left: { wrist: [0.09, 1.03, -1.645], fingers: [-0.3, 0.5, -0.8], palm: [-1, 0, 0] },
      right: { wrist: [-0.09, 0.9, -1.57], fingers: [0.3, 0.5, -0.8], palm: [1, 0, 0] },
    },
    // Beside the front knee, with the hand on top of the tube.
    stands: {
      base: [0, 0.53, -1.47],
      ahead: 0.42,
      aside: 0.42,
      right: { wrist: [0, 1.12, -1.72], fingers: [0, 0.75, -0.65], palm: [0, -0.65, -0.75] },
    },
  },
};

/** Where the legs part. Below this every point belongs to one leg only. */
const CROTCH = 0.86;

/** Adds the bones to the geometry, and returns the joints once it is centred. */
export function giveJoints(name: string, geometry: THREE.BufferGeometry): Rig {
  const rig = MEASURED[name];
  if (!rig) throw new Error(`no joints measured for ${name}`);
  closeHands(geometry, rig.arm);
  if (!rig.frame) pressPlates(geometry, rig.arm);
  const at = geometry.getAttribute("position");
  const faces = Array.from(geometry.getIndex()?.array ?? []);
  const carriers = new Carriers(at.count);
  const legs = legOf(rig, at, faces);
  const packed = packOf(rig, at, faces);
  const unfolds = bipodOf(rig, at, faces);
  const turns = barrelsOf(rig, at, faces);
  const { hip, knee, ankle } = rig.leg;
  const { shoulder, elbow, wrist } = rig.arm;

  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const add = (to: number, amount: number) => carriers.add(to, amount);
    if (z < -WEAPON_AHEAD_M) {
      const tool = unfolds[i] || (rig.tool && z < -TOOL_AHEAD_M);
      add(tool ? TOOL : turns[i] ? BARRELS : WEAPON, 1);
      carriers.finish(i);
      continue;
    }
    const pack = packed[i] ? 1 : 0;
    const bone = legs[i] === 1 ? RIGHT_LEG : LEFT_LEG;
    const leg = (1 - pack) * (1 - step(hip[1] - 0.08, hip[1] + 0.1, y));
    const shin = 1 - step(knee[1] - 0.09, knee[1] + 0.09, y);
    const foot = 1 - step(ankle[1] - 0.04, ankle[1] + 0.05, y);
    // In the middle of the trousers both legs pull the same.
    const across = y < CROTCH ? 1 : 0.5 + 0.5 * step(0, 0.12, Math.abs(x));
    const other = bone === LEFT_LEG ? RIGHT_LEG : LEFT_LEG;
    add(bone, leg * (1 - shin) * across);
    add(other, leg * (1 - shin) * (1 - across));
    add(bone + 1, leg * shin * (1 - foot));
    add(bone + 2, leg * shin * foot);

    const upper = 1 - leg;
    const chest = pack || step(rig.waist[1] - 0.08, rig.waist[1] + 0.17, y);
    const [out, limb] = [Math.abs(x), x > 0 ? RIGHT_ARM : LEFT_ARM];
    const framed = framedOf(rig, out, y);
    const head = (1 - pack) * (1 - framed) * headOf(rig, x, y);
    // The armpit stays with the chest. Fingers may hang lower than that.
    const sleeve =
      step(shoulder[0] - 0.05, shoulder[0] + 0.1, out) * (out > elbow[0] ? 1 : step(1.42, 1.55, y));
    const strut = out > (rig.frame?.out ?? 0) ? 1 : 0;
    const arm = (1 - pack) * (sleeve + (strut - sleeve) * framed);
    const fore = step(elbow[0] - 0.06, elbow[0] + 0.06, out);
    const hand = step(wrist[0] - 0.03, wrist[0] + 0.03, out);
    add(limb, upper * arm * (1 - fore));
    add(limb + 1, upper * arm * fore * (1 - hand));
    add(limb + 2, upper * arm * hand);
    add(PELVIS, upper * (1 - chest) * (1 - arm));
    add(TORSO, upper * chest * (1 - head) * (1 - arm));
    add(HEAD, upper * chest * head * (1 - arm));
    carriers.finish(i);
  }

  // Where the legs touch, the surface runs from one to the other. It would
  // stretch into a flap once they move apart.
  const limb = (i: number) => {
    const bone = carriers.main(i, 0.75) ?? PELVIS;
    return bone < LEFT_LEG || bone >= LEFT_ARM ? 0 : bone >= RIGHT_LEG ? 2 : 1;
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

/** How much of a point the head carries. The straps on the shoulders are close. */
function headOf({ neck }: Measured, x: number, y: number): number {
  const wide = 0.145 + 0.1 * step(1.8, 1.86, y);
  return step(neck[1] - 0.03, neck[1] + 0.05, y) * (1 - step(wide, wide + 0.045, Math.abs(x)));
}

/** How much of a point is part of a frame over the shoulders. The helmet is between its boxes. */
function framedOf({ frame }: Measured, out: number, y: number): number {
  return frame && out > 0.165 ? step(frame.above - 0.03, frame.above + 0.03, y) : 0;
}

/** Whether each point is on the back: loose pieces behind or over the body, or what is far enough back. */
function packOf(
  { packFrom, waist, middle, overhead = Number.POSITIVE_INFINITY }: Measured,
  at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  faces: readonly number[],
): boolean[] {
  const pieces = piecesOf(at, faces);
  const front = new Map<number, number>();
  const bottom = new Map<number, number>();
  pieces.forEach((piece, i) => {
    front.set(piece, Math.min(front.get(piece) ?? Number.POSITIVE_INFINITY, at.getZ(i)));
    bottom.set(piece, Math.min(bottom.get(piece) ?? Number.POSITIVE_INFINITY, at.getY(i)));
  });
  return pieces.map((piece, i) => {
    const behind = (front.get(piece) ?? 0) > middle[2] + 0.1;
    const over = (bottom.get(piece) ?? 0) > overhead;
    return behind || over || (at.getY(i) > waist[1] && at.getZ(i) > packFrom);
  });
}

/** Whether each point is on the legs of the gun, which are pieces of their own. */
function bipodOf(
  { bipod }: Measured,
  at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  faces: readonly number[],
): boolean[] {
  if (!bipod) return [];
  const { hinge } = bipod;
  return wholePieces(at, faces, (i) => {
    return Math.abs(at.getZ(i) - hinge[2]) < 0.055 && at.getY(i) < hinge[1] + 0.01;
  });
}

/** The same for barrels that turn, with the discs that hold them. */
function barrelsOf(
  { barrels }: Measured,
  at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  faces: readonly number[],
): boolean[] {
  return barrels ? wholePieces(at, faces, (i) => at.getZ(i) < barrels[2]) : [];
}

/** Whether each point is on a piece with nothing but points like that. */
function wholePieces(
  at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  faces: readonly number[],
  like: (point: number) => boolean,
): boolean[] {
  const pieces = piecesOf(at, faces);
  const others = new Set(pieces.filter((_, i) => !like(i)));
  return pieces.map((piece) => !others.has(piece));
}

/** The palms of spread arms face down. */
const DOWN = new THREE.Vector3(0, -1, 0);
/** Fingers bend from here on, in metres from the wrist, around something so thick. */
const [KNUCKLES_M, HANDLE_M] = [0.075, 0.04];
/** What is further above a hand than this is not part of it. */
const BACK_OF_HAND_M = 0.055;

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
      if (angle === 0 || point.y < -BACK_OF_HAND_M) continue;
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

/** The plates on the shoulders begin at this height, above the arms. */
const PLATES_M = 1.69;
const PRESSED_M = 0.035;

/** Plates that lie on spread arms would stand off from arms that hang down. */
function pressPlates(geometry: THREE.BufferGeometry, arm: Reach): void {
  const at = geometry.getAttribute("position");
  for (let i = 0; i < at.count; i++) {
    const [out, y] = [Math.abs(at.getX(i)), at.getY(i)];
    if (out > arm.elbow[0] || at.getZ(i) < -WEAPON_AHEAD_M) continue;
    const plate =
      step(PLATES_M, PLATES_M + 0.02, y) * step(arm.shoulder[0], arm.shoulder[0] + 0.08, out);
    at.setY(i, y - PRESSED_M * plate);
  }
}

/** 1 for points of the right leg and 0 for the left, found along the surface. */
function legOf(
  { leg }: Measured,
  at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  faces: readonly number[],
): Uint8Array {
  const isLeg = (i: number) => at.getY(i) < CROTCH && at.getZ(i) > -WEAPON_AHEAD_M;
  const pieceOf = piecesOf(at, faces, isLeg);
  const away = (i: number, side: 1 | -1) => {
    const [upper, lower] = at.getY(i) > leg.knee[1] ? [leg.hip, leg.knee] : [leg.knee, leg.ankle];
    const t = Math.min(1, Math.max(0, (upper[1] - at.getY(i)) / (upper[1] - lower[1])));
    return Math.hypot(
      at.getX(i) * side - upper[0] - (lower[0] - upper[0]) * t,
      at.getZ(i) - upper[2] - (lower[2] - upper[2]) * t,
    );
  };
  const rightward = (i: number) => away(i, -1) - away(i, 1);
  /** Per piece of surface: which leg it is closer to, and whether it has both feet. */
  const pieces = new Map<number, { sum: number; left: boolean; right: boolean }>();
  pieceOf.forEach((root, i) => {
    if (!isLeg(i)) return;
    const piece = pieces.get(root) ?? { sum: 0, left: false, right: false };
    piece.sum += rightward(i);
    if (at.getY(i) < leg.ankle[1]) piece[rightward(i) > 0 ? "right" : "left"] = true;
    pieces.set(root, piece);
  });
  return Uint8Array.from(pieceOf, (root, i) => {
    if (!isLeg(i)) return at.getX(i) > 0 ? 1 : 0;
    const { sum = 0, left, right } = pieces.get(root) ?? {};
    // Trousers that touch make one piece of both legs.
    return (left && right ? rightward(i) : sum) > 0 ? 1 : 0;
  });
}

/** What puts an item, or a hand, from its place in the model to one on the body. */
function placed(from: Spot, { at, pitch, yaw, roll }: Place): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeTranslation(...at)
    .multiply(
      new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-pitch, -yaw, -roll, "YXZ")),
    )
    .multiply(new THREE.Matrix4().makeTranslation(...from).invert());
}

/** Held so that it points straight ahead once somebody aims. */
function aimed(end: Spot, shoulder: Spot, aiming: Exclude<Measured["aiming"], Place>) {
  const matrix = () => new THREE.Matrix4();
  return matrix()
    .makeTranslation(...shoulder)
    .multiply(matrix().makeRotationY(aiming.across))
    .multiply(matrix().makeRotationX(aiming.bend - aiming.raise))
    .multiply(matrix().makeRotationY(aiming.twist))
    .multiply(
      matrix()
        .makeTranslation(...end)
        .invert(),
    );
}

function centred(rig: Measured, geometry: THREE.BufferGeometry): Rig {
  const [dx, , dz] = rig.middle;
  geometry.translate(-dx, 0, -dz);
  const move = ([x, y, z]: Spot): Spot => [x - dx, y, z - dz];
  const shift = <T extends object>(spots: T): T =>
    Object.fromEntries(
      Object.entries(spots).map(([name, v]) => [name, Array.isArray(v) ? move(v as never) : v]),
    ) as T;
  const mirror = <T extends object>(spots: T): T =>
    Object.fromEntries(
      Object.entries(spots).map(([name, v]) => [name, Array.isArray(v) ? mirrored(v as never) : v]),
    ) as T;
  const leg = shift(rig.leg);
  const [right, left] = [shift(rig.arm), shift(mirror(rig.arm))];

  const shoulder = move(rig.shoulder);
  const { aiming, weapon, tool, stands, bipod, barrels, keel } = rig;
  const grip = (reach: Reach, { wrist, fingers, palm }: Grip) =>
    grasp(reach, { wrist: move(wrist), fingers, palm });
  const item = ({ end, stow, ...grips }: Carried, hold: THREE.Matrix4): Item => {
    const onBack = stow ? placed(move(end), shift(stow)) : hold;
    return { hold, stow: onBack, left: grip(left, grips.left), right: grip(right, grips.right) };
  };
  return {
    middle: move(rig.middle),
    waist: move(rig.waist),
    neck: move(rig.neck),
    shoulder,
    muzzle: move(rig.muzzle),
    astride: rig.astride ?? 0,
    leftLeg: legFrom({ ...mirror(leg), toes: -leg.toes }),
    rightLeg: legFrom(leg),
    leftArm: armFrom(left, -1),
    rightArm: armFrom(right, 1),
    weapon: item(
      weapon,
      "at" in aiming
        ? placed(move(weapon.end), shift(aiming))
        : aimed(move(weapon.end), shoulder, aiming),
    ),
    ...(tool && { tool: item(tool, placed(move(tool.end), shift(tool.hold))) }),
    ...(stands && {
      stands: {
        base: move(stands.base),
        home: new THREE.Matrix4().makeTranslation(...move(stands.base)).invert(),
        ahead: stands.ahead,
        aside: stands.aside,
        right: grip(right, stands.right),
      },
    }),
    ...(bipod && { bipod: { hinge: move(bipod.hinge), feet: move(bipod.feet) } }),
    ...(barrels && { barrels: move(barrels) }),
    ...(keel && { keel: keel.map(move) }),
  };
}

const vector = (spot: Spot) => new THREE.Vector3(...spot);

/** Takes a hand from its place in the model to a grip. */
function grasp({ wrist, fingertips }: Reach, grip: Grip): THREE.Matrix4 {
  const at = vector(wrist);
  const home = handAt(at, vector(fingertips).sub(at), DOWN);
  return handAt(vector(grip.wrist), vector(grip.fingers), vector(grip.palm)).multiply(
    home.invert(),
  );
}

function armFrom(reach: Reach, side: 1 | -1): Arm {
  const [a, b, c] = [vector(reach.shoulder), vector(reach.elbow), vector(reach.wrist)];
  // Of a spread arm, the elbow points backwards.
  const axis = new THREE.Vector3()
    .subVectors(c, a)
    .cross(new THREE.Vector3(0, 0, 1))
    .normalize();
  return {
    ...reach,
    upper: a.distanceTo(b),
    fore: b.distanceTo(c),
    upperHome: along(new THREE.Matrix4(), a, b, axis).invert(),
    foreHome: along(new THREE.Matrix4(), b, c, axis).invert(),
    hanging: grasp(reach, {
      wrist: [side * 0.37, 1.04, -0.07],
      fingers: [0, -1, -0.25],
      palm: [-side, 0, 0],
    }),
    covering: grasp(reach, {
      wrist: [side * 0.24, 1.8, -0.12],
      fingers: [-side * 0.25, 1, 0.3],
      palm: [-side, -0.2, 0],
    }),
    throwing: grasp(reach, { wrist: [0, 0, 0], fingers: [0, 1, 0.3], palm: [0, 0, -1] }),
  };
}

function legFrom({ hip, knee, ankle, toes }: Joints): Leg {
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
