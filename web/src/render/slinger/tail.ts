/** The shapes that the tail of the slinger takes, and where each of its pieces is then. */

import * as THREE from "three";
import { LINE, TAIL_BONES } from "./rig.ts";

/** Which way a piece goes, in radians: from straight back over the top to the front, and to the right. */
export interface Way {
  up: number;
  aside: number;
}
export type Shape = readonly Way[];

const v = () => new THREE.Vector3();
const directed = (out: THREE.Vector3, { up, aside }: Way): THREE.Vector3 =>
  out.set(Math.sin(aside), Math.sin(up) * Math.cos(aside), Math.cos(up) * Math.cos(aside));

const line = LINE.map((spot) => new THREE.Vector3(...spot));
const pieces = line.slice(1).map((to, k) => to.clone().sub(line[k] as THREE.Vector3));
const lengths = pieces.map((piece) => piece.length());

const shape = (ups: readonly number[], asides: readonly number[]): Shape =>
  ups.map((up, k) => ({ up: (up * Math.PI) / 180, aside: ((asides[k] ?? 0) * Math.PI) / 180 }));

/** Over its back, with the lance in front of its left side. The model has it even higher. */
export const HELD = shape(
  [8, 23, 46, 86, 138, 172, 193, 211, 226, 233],
  [16, 15, 9, -12, -30, -32, -22, -16, -7, -4],
);
/** Drawn back: the lance is above its back and points at whoever is ahead. */
export const DRAWN = shape(
  [6, 10, 20, 40, 76, 116, 150, 172, 181, 185],
  [8, 6, 2, -4, -8, -8, -5, -3, 0, 0],
);
/** As the lance leaves the fork, and how far the tail goes on after that. */
export const THROWN = shape(
  [30, 50, 84, 116, 140, 158, 170, 178, 184, 188],
  [4, 2, 0, -2, -4, -4, -3, 0, 0, 0],
);
export const FLUNG = shape(
  [46, 72, 104, 132, 156, 174, 190, 204, 218, 230],
  [4, 2, 0, -2, -4, -4, -3, 0, 2, 4],
);
/** On the ground beside it, in a hook, once it is dead. */
export const LIMP = shape(
  [-12, -30, -12, -2, 0, 180, 180, 180, 180, 180],
  [8, 20, 38, 58, 80, 76, 56, 40, 26, 34],
);

/** From one shape to another. The root is ahead of the tip by `lag`, as in a whip. */
export function between(from: Shape, to: Shape, t: number, lag = 0): Shape {
  if (t <= 0) return from;
  if (t >= 1) return to;
  return from.map((a, k) => {
    const b = to[k] ?? a;
    const part = Math.min(1, Math.max(0, t * (1 + lag) - (lag * k) / (TAIL_BONES - 1)));
    return { up: a.up + (b.up - a.up) * part, aside: a.aside + (b.aside - a.aside) * part };
  });
}

const turns = Array.from({ length: TAIL_BONES }, () => new THREE.Quaternion());
/** How each piece is turned against the one before it, in the model. */
const rests = pieces.map((piece, k) => {
  const [before, own] = [(pieces[k - 1] ?? piece).clone().normalize(), piece.clone().normalize()];
  return new THREE.Quaternion().setFromUnitVectors(before, own).invert();
});
const [now, last, joint, more] = [v(), v(), v(), new THREE.Quaternion()];
const [slide, home, back] = [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()];
const [begins, ends] = [v(), v()];
/** From the ground to the middle of it, and how steeply it is laid down and up at most. */
const [HIGH_M, DOWN, UP] = [0.13, 0.6, 0.95];

/** Where the tail comes to lie: the height of the ground, and how much it goes by that, from 0 to 1. */
export interface Floor {
  ground: (right: number, ahead: number) => number;
  part: number;
}

/** Turns `now` up or down until the piece of that length ends on the ground. */
function rest(root: THREE.Matrix4, long: number, { ground, part }: Floor): void {
  begins.copy(joint).applyMatrix4(root);
  ends.copy(joint).addScaledVector(now, long).applyMatrix4(root);
  const lowest = ground(ends.x, -ends.z) + HIGH_M;
  const wanted = Math.max(lowest, ends.y + (lowest - ends.y) * part);
  const own = (ends.y - begins.y) / long;
  const [least, most] = [Math.min(own, -DOWN), Math.max(own, UP)];
  const rises = Math.min(most, Math.max(least, (wanted - begins.y) / long));
  ends.sub(begins).setY(0);
  if (ends.lengthSq() < 1e-6) return;
  ends.setLength(Math.sqrt(Math.max(0, 1 - rises * rises))).setY(rises);
  now.copy(ends).transformDirection(back.copy(root).invert());
}

/** Hangs the pieces on whatever is in `root`, one after the other. They never twist. */
export function hang(
  out: readonly THREE.Matrix4[],
  root: THREE.Matrix4,
  tail: Shape,
  floor?: Floor,
): void {
  joint.copy(line[0] as THREE.Vector3);
  for (let k = 0; k < TAIL_BONES; k++) {
    const [turn, before, bone] = [turns[k], turns[k - 1], out[k]];
    if (!turn || !bone) continue;
    directed(now, tail[k] ?? { up: 0, aside: 0 });
    if (floor) rest(root, lengths[k] ?? 0, floor);
    if (before) {
      turn
        .setFromUnitVectors(last, now)
        .multiply(before)
        .multiply(rests[k] ?? more.identity());
    } else {
      turn.setFromUnitVectors(last.copy(pieces[0] as THREE.Vector3).normalize(), now);
    }
    const at = line[k] as THREE.Vector3;
    bone.copy(root).multiply(slide.makeTranslation(joint));
    bone.multiply(home.makeRotationFromQuaternion(turn));
    bone.multiply(slide.makeTranslation(-at.x, -at.y, -at.z));
    joint.addScaledVector(now, lengths[k] ?? 0);
    last.copy(now);
  }
}
