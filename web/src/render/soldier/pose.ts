/**
 * How a soldier holds themselves. A pose says where the hips and the feet are
 * and how the back is bent. The knees follow from that, so a foot that stands
 * on the ground stays there. Hands go to what they hold, and elbows follow.
 *
 * Angles are in radians. Leaning forward and turning right are positive.
 */

import * as THREE from "three";
import { along, hinge, NUMBERS_PER_BONE, type Spot, writeBones } from "../joints.ts";
import {
  type Arm,
  BARRELS,
  bonesIn,
  HEAD,
  LEFT_ARM,
  LEFT_LEG,
  type Leg,
  PELVIS,
  RIGHT_ARM,
  RIGHT_LEG,
  type Rig,
  TOOL,
  TORSO,
  WEAPON,
} from "./rig.ts";

/** Numbers that `bend` writes. */
export const boneNumbers = (rig: Rig): number => bonesIn(rig) * NUMBERS_PER_BONE;

export interface Foot {
  /** Of the ankle, in metres to the right of and ahead of the middle. */
  x: number;
  ahead: number;
  /** Of the sole above the ground. */
  lift: number;
  /** Heel up is positive. It then stands on the toes. */
  pitch: number;
  turn: number;
  /** Which way the knee points. */
  kneeOut: number;
  kneeUp: number;
  kneeAhead: number;
}

export interface Pose {
  /** Of the hips, from where they are in the model. */
  up: number;
  ahead: number;
  side: number;
  pitch: number;
  yaw: number;
  roll: number;
  /** Of the back, on top of what the hips do. */
  bend: number;
  twist: number;
  sway: number;
  nod: number;
  look: number;
  /** Raises the weapon, points it to the right, and pushes it back and up. */
  raise: number;
  across: number;
  back: number;
  heave: number;
  /** Whether the weapon stands on the ground, if it is one that can. */
  planted: number;
  /** Whether the legs of the gun are folded out, and whether it stands on them. */
  bipod: number;
  rest: number;
  /** Where it stands then, in metres from the middle, and which way it points. */
  restRight: number;
  restAhead: number;
  /** How much higher than the feet that is, or 0 for the ground there. */
  restHigh: number;
  restAcross: number;
  /** Whether the tool is in the hands, and the weapon on the back. */
  tool: number;
  /** Whether the hands let go and hang down, or cover the head. */
  loose: number;
  cover: number;
  /**
   * Whether the right hand has let go to throw. It is on a circle round its
   * shoulder then: `swing` is 0 above it and positive ahead of it, and `reach`
   * is how far the arm is stretched, from 0 to 1. The circle leans inwards, and
   * `apart` is how much less it does, in radians.
   */
  throws: number;
  swing: number;
  reach: number;
  apart: number;
  /**
   * How far the barrels are turned, for those that do. They turn on by
   * themselves, so `mix` leaves this alone.
   */
  spun: number;
  left: Foot;
  right: Foot;
}

export type Changes = Partial<Omit<Pose, "left" | "right">> & {
  left?: Partial<Foot>;
  right?: Partial<Foot>;
};

function atRest({ ankle, toes }: Leg): Foot {
  const [x, , z] = ankle;
  return { x, ahead: -z, lift: 0, pitch: 0, turn: toes, kneeOut: 0, kneeUp: 0, kneeAhead: 1 };
}

const STRAIGHT = {
  up: 0,
  ahead: 0,
  side: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  bend: 0,
  twist: 0,
  sway: 0,
  nod: 0,
  look: 0,
  raise: 0,
  across: 0,
  back: 0,
  heave: 0,
  planted: 0,
  bipod: 0,
  rest: 0,
  restRight: 0,
  restAhead: 0,
  restHigh: 0,
  restAcross: 0,
  tool: 0,
  loose: 0,
  cover: 0,
  throws: 0,
  swing: 0,
  reach: 0,
  apart: 0,
};

/** The pose in which the model was made, with some things changed. */
export function pose(rig: Rig, changes: Changes = {}): Pose {
  const foot = (leg: Leg, to: Partial<Foot> = {}, side: 1 | -1): Foot => {
    const { x = leg.ankle[0] - side * rig.astride } = to;
    return { ...atRest(leg), ...to, x: x + side * rig.astride };
  };
  return {
    ...STRAIGHT,
    spun: 0,
    ...changes,
    left: foot(rig.leftLeg, changes.left, -1),
    right: foot(rig.rightLeg, changes.right, 1),
  };
}

const FOOT_NUMBERS = Object.keys(atRestNowhere()) as (keyof Foot)[];
const POSE_NUMBERS = Object.keys(STRAIGHT) as (keyof typeof STRAIGHT)[];

function atRestNowhere(): Foot {
  return { x: 0, ahead: 0, lift: 0, pitch: 0, turn: 0, kneeOut: 0, kneeUp: 0, kneeAhead: 0 };
}

export function mixFeet(a: Foot, b: Foot, t: number): Foot {
  const out = { ...a };
  for (const key of FOOT_NUMBERS) out[key] += (b[key] - a[key]) * t;
  return out;
}

/** From one pose, at 0, to another, at 1. */
export function mix(a: Pose, b: Pose, t: number): Pose {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const out = { ...a, left: mixFeet(a.left, b.left, t), right: mixFeet(a.right, b.right, t) };
  for (const key of POSE_NUMBERS) out[key] += (b[key] - a[key]) * t;
  return out;
}

const bones = Array.from({ length: BARRELS + 1 }, () => new THREE.Matrix4());
/** By how many of them there are. */
const some = bones.map((_, last) => bones.slice(0, last + 1));
const boneAt = (index: number): THREE.Matrix4 => bones[index] as THREE.Matrix4;
const [pelvis, torso, head] = [boneAt(PELVIS), boneAt(TORSO), boneAt(HEAD)];
const [weapon, tool, barrels] = [boneAt(WEAPON), boneAt(TOOL), boneAt(BARRELS)];
const euler = new THREE.Euler();
const [shift, turn] = [new THREE.Matrix4(), new THREE.Matrix4()];
const [carried, standing, hanging, grip] = [
  new THREE.Matrix4(),
  new THREE.Matrix4(),
  new THREE.Matrix4(),
  new THREE.Matrix4(),
];
const [from, to] = [new THREE.Quaternion(), new THREE.Quaternion()];
const [here, there] = [new THREE.Vector3(), new THREE.Vector3()];

/**
 * Moves `out`, which neither shrinks nor grows, some of the way to another place.
 * On the way it turns about a point of its own: the wrist of a hand, for one.
 */
function goTo(out: THREE.Matrix4, other: THREE.Matrix4, share: number, about: Spot): void {
  if (share <= 0) return;
  if (share >= 1) {
    out.copy(other);
    return;
  }
  here.set(...about).applyMatrix4(out);
  here.lerp(there.set(...about).applyMatrix4(other), share);
  from.setFromRotationMatrix(out).slerp(to.setFromRotationMatrix(other), share);
  out.makeRotationFromQuaternion(from);
  here.sub(there.set(...about).applyMatrix4(out));
  out.setPosition(here);
}

/** From the ankle to the ball of the foot, and to the heel. */
const [TOE_M, HEEL_M] = [0.24, 0.07];

/**
 * Writes the bones into an array, from some index on. `ground` is the height of
 * the ground to the right and ahead of the middle.
 */
export function bend(
  out: Float32Array,
  offset: number,
  rig: Rig,
  p: Pose,
  ground: (right: number, ahead: number) => number,
): void {
  pelvis.identity();
  hinge(pelvis, rig.middle, p.pitch, p.yaw, p.roll, [p.side, p.up, -p.ahead]);
  torso.copy(pelvis);
  hinge(torso, rig.waist, p.bend, p.twist, p.sway);
  head.copy(torso);
  hinge(head, rig.neck, p.nod, p.look, 0);
  carried.copy(torso);
  // Sideways first, so that it means the same however high the weapon points.
  hinge(carried, rig.shoulder, -p.raise, p.across, 0, [0, p.heave, p.back], "XYZ");
  bendLeg(LEFT_LEG, rig.leftLeg, p.left, ground);
  bendLeg(RIGHT_LEG, rig.rightLeg, p.right, ground);

  // One of them is in the hands, and the other on the back.
  const digs = rig.tool !== undefined && p.tool > 0.5;
  if (digs) weapon.multiplyMatrices(torso, rig.weapon.stow);
  else weapon.multiplyMatrices(carried, rig.weapon.hold);
  if (rig.keel && !digs) setDown(rig.keel, ground);
  if (rig.tool) {
    if (digs) tool.multiplyMatrices(carried, rig.tool.hold);
    else tool.multiplyMatrices(torso, rig.tool.stow);
  }
  const [item, held] = digs && rig.tool ? [rig.tool, tool] : [rig.weapon, weapon];
  if (rig.bipod) standOnLegs(rig.bipod, p, ground);
  let [left, free, right] = [p.loose, p.loose, item.right];
  if (rig.stands && p.planted > 0) {
    const { home, ahead, aside } = rig.stands;
    standing.makeRotationY(-p.across).multiply(home);
    standing.premultiply(shift.makeTranslation(aside, ground(aside, ahead), -ahead));
    goTo(weapon, standing, p.planted, rig.stands.base);
    left = Math.max(left, p.planted);
    // While it goes up or down it is out of reach for a moment.
    free = Math.max(free, 2 * p.planted * (1 - p.planted));
    right = grip.copy(right);
    goTo(right, rig.stands.right, p.planted, rig.rightArm.wrist);
  }
  bendArm(LEFT_ARM, rig.leftArm, held, item.left, left, p.cover);
  bendArm(RIGHT_ARM, rig.rightArm, held, right, free, p.cover, p);
  if (rig.barrels) hinge(barrels.copy(weapon), rig.barrels, 0, 0, p.spun);
  writeBones(out, offset, some[bonesIn(rig) - 1] ?? bones);
}

/** Lifts the weapon until none of these is in the ground any more. */
function setDown(corners: readonly Spot[], ground: (right: number, ahead: number) => number): void {
  let deep = 0;
  for (const corner of corners) {
    here.set(...corner).applyMatrix4(weapon);
    deep = Math.max(deep, ground(here.x, -here.z) - here.y);
  }
  here.setFromMatrixPosition(weapon);
  weapon.setPosition(here.x, here.y + deep, here.z);
}

/** Folded, the legs of a gun lie along the barrel, closer together. */
const [FOLDED, CLOSED] = [1.5, 0.35];
const closing = new THREE.Vector3();

/** Puts the gun on its legs as far as it stands on them, and folds those out. */
function standOnLegs(
  { hinge: joint, feet }: NonNullable<Rig["bipod"]>,
  { bipod, rest, restRight, restAhead, restHigh, restAcross, back }: Pose,
  ground: (right: number, ahead: number) => number,
): void {
  if (rest > 0) {
    standing.makeRotationY(-restAcross);
    const high = restHigh > 0 ? restHigh : ground(restRight, restAhead);
    standing.setPosition(restRight, high, -restAhead);
    standing.multiply(shift.makeTranslation(-feet[0], -feet[1], back - feet[2]));
    goTo(weapon, standing, rest, feet);
  }
  tool.copy(weapon);
  hinge(tool, joint, -FOLDED * (1 - bipod), 0, 0);
  tool.scale(closing.set(CLOSED + (1 - CLOSED) * bipod, 1, 1));
}

const nowhere = new Float32Array((BARRELS + 1) * NUMBERS_PER_BONE);

/** Where the legs of a gun would stand that is held like this. */
export function legsUnder(rig: Rig, held: Pose): { right: number; ahead: number; high: number } {
  if (!rig.bipod) throw new Error("this gun has no legs");
  bend(nowhere, 0, rig, held, () => 0);
  const { x, y, z } = here.set(...rig.bipod.feet).applyMatrix4(weapon);
  return { right: x, ahead: -z, high: y };
}

const [hip, knee, ankle] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const [shoulder, elbow, wrist] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const [way, bow, axis] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/**
 * Finds the joint in the middle of a limb, which bends towards `bow`. Leaves the
 * way along the limb in `way`, and what the joint turns about in `axis`.
 */
function middleOf(
  out: THREE.Vector3,
  from: THREE.Vector3,
  far: number,
  upper: number,
  lower: number,
): void {
  bow.addScaledVector(way, -bow.dot(way)).normalize();
  const reach = (upper * upper - lower * lower + far * far) / (2 * far);
  out
    .copy(from)
    .addScaledVector(way, reach)
    .addScaledVector(bow, Math.sqrt(Math.max(0, upper * upper - reach * reach)));
  axis.crossVectors(way, bow);
}

/** An arm comes from the side when it is back, and ends on the other. In radians. */
const [FROM_SIDE, TO_SIDE] = [0.3, 0.25];

/** Where the hand of an arm is that throws. */
function swung(arm: Arm, swing: number, reach: number, apart: number): THREE.Matrix4 {
  hanging.multiplyMatrices(torso, shift.makeTranslation(...arm.shoulder));
  hanging.multiply(turn.makeRotationX(-swing));
  hanging.multiply(turn.makeRotationZ(TO_SIDE * swing - FROM_SIDE - apart));
  hanging.multiply(shift.makeTranslation(0, reach * (arm.upper + arm.fore), 0));
  return hanging.multiply(arm.throwing);
}

/** How far a shoulder gives if the arm is too short, in metres. */
const SHOULDER_GIVES_M = 0.12;

/** Puts the hand where it should be, and the elbow where the arm then has it. */
function bendArm(
  bone: number,
  arm: Arm,
  held: THREE.Matrix4,
  grip: THREE.Matrix4,
  loose: number,
  cover: number,
  thrown?: Pose,
): void {
  const hand = boneAt(bone + 2).multiplyMatrices(held, grip);
  goTo(hand, hanging.multiplyMatrices(torso, arm.hanging), loose, arm.wrist);
  goTo(hand, hanging.multiplyMatrices(head, arm.covering), cover, arm.wrist);
  if (thrown && thrown.throws > 0) {
    const { throws, swing, reach, apart } = thrown;
    goTo(hand, swung(arm, swing, reach, apart), throws, arm.wrist);
  }
  wrist.set(...arm.wrist).applyMatrix4(hand);
  shoulder.set(...arm.shoulder).applyMatrix4(torso);
  way.subVectors(wrist, shoulder);
  let far = way.length();
  way.normalize();
  const most = (arm.upper + arm.fore) * 0.99;
  const gives = Math.min(SHOULDER_GIVES_M, Math.max(0, far - most));
  shoulder.addScaledVector(way, gives);
  far = Math.min(most, far - gives);
  // Elbows hang down and a little out, whichever way the body leans.
  bow.set(bone === LEFT_ARM ? -0.6 : 0.6, -0.5, 0).transformDirection(torso);
  bow.y -= 0.7;
  middleOf(elbow, shoulder, far, arm.upper, arm.fore);
  along(boneAt(bone), shoulder, elbow, axis).multiply(arm.upperHome);
  along(boneAt(bone + 1), elbow, wrist, axis).multiply(arm.foreHome);
}

/** Puts the foot where it should be, and the knee where the leg then has it. */
function bendLeg(
  bone: number,
  rest: Leg,
  foot: Foot,
  ground: (right: number, ahead: number) => number,
): void {
  hip.set(...rest.hip).applyMatrix4(pelvis);

  // On its toes or its heel, the ankle moves around the one that stands.
  const pivot = foot.pitch > 0 ? TOE_M : -HEEL_M;
  const [sin, cos] = [Math.sin(foot.pitch), Math.cos(foot.pitch)];
  const height = rest.ankle[1];
  const forward = pivot - pivot * cos + height * sin;
  const rise = height * cos + pivot * sin;
  ankle.set(
    foot.x + Math.sin(foot.turn) * forward,
    ground(foot.x, foot.ahead) + foot.lift + rise,
    -foot.ahead - Math.cos(foot.turn) * forward,
  );

  const { thigh, shin } = rest;
  way.subVectors(ankle, hip);
  const far = Math.min(way.length(), (thigh + shin) * 0.998);
  way.normalize();
  ankle.copy(hip).addScaledVector(way, far);
  bow.set(foot.kneeOut * (bone === LEFT_LEG ? -1 : 1), foot.kneeUp, -foot.kneeAhead);
  middleOf(knee, hip, far, thigh, shin);

  along(boneAt(bone), hip, knee, axis).multiply(rest.thighHome);
  along(boneAt(bone + 1), knee, ankle, axis).multiply(rest.shinHome);
  const [x, y, z] = rest.ankle;
  boneAt(bone + 2)
    .makeRotationFromEuler(euler.set(-foot.pitch, -foot.turn, 0, "YXZ"))
    .setPosition(ankle)
    .multiply(turn.makeRotationY(rest.toes))
    .multiply(shift.makeTranslation(-x, -y, -z));
}
