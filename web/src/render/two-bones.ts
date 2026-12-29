/** Limbs of two bones with a knee or an elbow in between: those of the large creatures. */

import * as THREE from "three";
import type { Foot } from "./gait.ts";
import { along, type Spot } from "./joints.ts";
import { tilt } from "./place.ts";

export interface TwoBones {
  /** In the model, in metres. */
  root: THREE.Vector3;
  middle: THREE.Vector3;
  end: THREE.Vector3;
  lengths: readonly [upper: number, lower: number];
  /** Which way the middle bulges, in the model. */
  bow: THREE.Vector3;
  /** Bring both bones from their places to the origin, along x. */
  homes: readonly [THREE.Matrix4, THREE.Matrix4];
}

/** `side` is -1 for the left one of a pair that was measured on the right. */
export function twoBones(spots: readonly [Spot, Spot, Spot], side: number): TwoBones {
  const at = ([x, y, z]: Spot) => new THREE.Vector3(x * side, y, z);
  const [root, middle, end] = [at(spots[0]), at(spots[1]), at(spots[2])];
  const way = end.clone().sub(root).normalize();
  const bow = middle.clone().sub(root);
  bow.addScaledVector(way, -bow.dot(way)).normalize();
  const axis = way.clone().cross(bow);
  return {
    root,
    middle,
    end,
    lengths: [root.distanceTo(middle), middle.distanceTo(end)],
    bow,
    homes: [
      along(new THREE.Matrix4(), root, middle, axis).invert(),
      along(new THREE.Matrix4(), middle, end, axis).invert(),
    ],
  };
}

/** A limb never gets quite straight, as it would flip from one side to the other. */
const STRAIGHT = 0.998;
const v = () => new THREE.Vector3();
const [from, knee, tip, way, out, axis] = [v(), v(), v(), v(), v(), v()];

/**
 * Bends a limb that hangs on `parent` until its end is at `to`, or as close to
 * it as it gets. Returns by how much it falls short.
 */
export function reach(
  { root, lengths: [a, b], homes }: TwoBones,
  parent: THREE.Matrix4,
  to: THREE.Vector3,
  bow: THREE.Vector3,
  upper: THREE.Matrix4,
  lower: THREE.Matrix4,
): number {
  from.copy(root).applyMatrix4(parent);
  way.subVectors(to, from);
  const wanted = way.length();
  way.divideScalar(wanted);
  const far = Math.min((a + b) * STRAIGHT, Math.max(Math.abs(a - b) / STRAIGHT, wanted));
  out.copy(bow).addScaledVector(way, -bow.dot(way)).normalize();
  const ahead = (a * a - b * b + far * far) / (2 * far);
  const aside = Math.sqrt(Math.max(0, a * a - ahead * ahead));
  knee.copy(from).addScaledVector(way, ahead).addScaledVector(out, aside);
  tip.copy(from).addScaledVector(way, far);
  axis.crossVectors(way, out);
  along(upper, from, knee, axis).multiply(homes[0]);
  along(lower, knee, tip, axis).multiply(homes[1]);
  return Math.abs(wanted - far);
}

type Ground = (right: number, ahead: number) => number;
const [slide, short] = [new THREE.Matrix4(), v()];
/** A foot is tilted no further than this, whatever it stands on. */
const MOST_TILT = 0.8;
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));

/** Puts a foot flat on the ground that reaches so far to each side, and in the model is at `home`. */
export function plant(
  out: THREE.Matrix4,
  { right, ahead, lift, turn }: Foot,
  home: { readonly right: number; readonly ahead: number },
  ground: Ground,
  sole: number,
): void {
  const over = (r: number, a: number) =>
    limit(MOST_TILT, (ground(right + r, ahead + a) - ground(right - r, ahead - a)) / (2 * sole));
  const slope = { climb: over(0, sole), bank: over(sole, 0) };
  tilt(out, slope, turn, right, ground(right, ahead) + lift, -ahead);
  out.multiply(slide.makeTranslation(-home.right, 0, home.ahead));
}

/** Has a leg reach for a foot. If it is not that long, it takes the foot along. */
export function stand(
  limb: TwoBones,
  parent: THREE.Matrix4,
  foot: THREE.Matrix4,
  bow: THREE.Vector3,
  upper: THREE.Matrix4,
  lower: THREE.Matrix4,
): void {
  const to = short.copy(limb.end).applyMatrix4(foot);
  if (reach(limb, parent, to, bow, upper, lower) < 1e-3) return;
  const { x, y, z } = to;
  to.copy(limb.end).applyMatrix4(lower);
  foot.premultiply(slide.makeTranslation(to.x - x, to.y - y, to.z - z));
}
