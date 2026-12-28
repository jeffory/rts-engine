/**
 * What soldiers do who clear a structure: they press against the wall beside its
 * door, lean round the post to shoot, and go through with the weapon up. The
 * door is on some `side` of them, 1 for the right one and -1 for the left.
 */

import { aim, aimed, type Manner, type Moment, run, type Shot } from "./moves.ts";
import { type Pose, pose } from "./pose.ts";
import type { Rig } from "./rig.ts";

/** How long they stay in the door after a shot, in seconds. */
export const LEANS_SECONDS = 0.7;
/** Held below the shoulder, and no use when it points up. */
const heavy = ({ setsUp, shielded }: Manner): boolean => setsUp || shielded;

/** With the back to the wall and the weapon close, looking at the door. */
export function press(rig: Rig, manner: Manner, side: number, seconds: number): Pose {
  const breath = Math.sin(seconds * 2.1);
  return pose(rig, {
    up: -0.1 + 0.004 * breath,
    ahead: -0.13,
    pitch: -0.1,
    bend: -0.02 + 0.012 * breath,
    nod: 0.06,
    look: side * (1.05 + 0.1 * Math.sin(seconds * 0.8)),
    raise: heavy(manner) ? manner.carry[0] : 0.95,
    across: heavy(manner) ? 0 : 0.2,
    left: { ahead: 0.16, x: -0.17, turn: -0.3, kneeOut: 0.25 },
    right: { ahead: 0.2, x: 0.17, turn: 0.3, kneeOut: 0.25 },
  });
}

/** The same, but away from the door and small, as something is about to go off. */
export function shield(rig: Rig, manner: Manner, side: number, seconds: number): Pose {
  const p = press(rig, manner, side, seconds);
  p.up -= 0.17;
  p.pitch = 0.02;
  p.bend = 0.3;
  p.twist = -0.35 * side;
  p.nod = 0.5;
  p.look = -0.55 * side;
  p.raise = heavy(manner) ? manner.carry[0] : 0.35;
  return p;
}

/** Round the post, with no more in the door than the weapon needs. */
export function lean(rig: Rig, manner: Manner, moment: Moment, side: number): Pose {
  const p = aim(rig, manner, moment);
  p.up -= 0.05;
  p.side += 0.12 * side;
  p.roll += 0.12 * side;
  p.sway += 0.24 * side;
  // The foot next to the door carries them.
  const [near, far] = side > 0 ? [p.right, p.left] : [p.left, p.right];
  near.x += 0.14 * side;
  far.x += 0.02 * side;
  far.pitch = Math.max(far.pitch, 0.35);
  return p;
}

/** A blast has thrown them forwards, `ago` seconds since. They duck and cover their heads. */
export function reel(rig: Rig, manner: Manner, ago: number): Pose {
  const pushed = Math.exp(-4 * ago);
  const sways = Math.sin(3.3 * ago) * (1 - pushed);
  const p = pose(rig, {
    up: -0.3 - 0.06 * pushed,
    ahead: 0.1 * pushed,
    pitch: 0.1 + 0.2 * pushed,
    bend: 0.52 + 0.05 * sways,
    sway: 0.09 * sways,
    twist: 0.14 * sways,
    nod: 0.5 - 0.1 * sways,
    look: 0.2 * sways,
    left: { ahead: 0.2, x: -0.2, turn: -0.3 },
    right: { ahead: -0.16, x: 0.22, turn: 0.5, pitch: 0.4 },
  });
  [p.loose, p.cover] = [1, 1];
  // The weapon hangs from its sling, or stands there.
  if (manner.planted) p.planted = 1;
  else [p.raise, p.across, p.back] = [heavy(manner) ? 0.3 : -1.25, 0.2, 0.05];
  if (manner.shielded) p.raise = 0.75;
  return p;
}

/** Through the door and across the room, low and with the weapon up. */
export function storm(rig: Rig, manner: Manner, phase: number, speed: number, shot: Shot): Pose {
  const p = aimed(manner, run(rig, manner, phase, speed, NO_KICK), shot);
  p.up -= 0.1;
  p.bend += 0.12;
  p.nod -= 0.1;
  // What is as long as this and held as low would point at the floor.
  if (manner.shielded) p.raise += 0.64;
  return p;
}
/** `aimed` adds the kick of the shot, which `run` would do once more. */
const NO_KICK: Shot = { ago: Number.POSITIVE_INFINITY, side: 0 };
