/**
 * What those who dig for a living look like until they have models: work frames
 * over the bodies of others, and machines made of blocks. They face -z.
 */

import type { Spot } from "./joints.ts";
import {
  BARRELS,
  HEAD,
  LEFT_ARM,
  LEFT_LEG,
  RIGHT_ARM,
  RIGHT_LEG,
  TORSO,
  WEAPON,
} from "./soldier/rig.ts";
import { type Gear, UnitBlocks } from "./unit-blocks.ts";
import { ARM, DRUM, GUN, HULL, type Machine, type Rig, TURRET, WHEELS } from "./vehicle/rig.ts";

const [OCHRE, WORN, BROWN] = [0xb09240, 0x8a7439, 0x64503a];
const [STEEL, DARK, RUBBER, GLASS] = [0x5a5852, 0x2b2924, 0x1b1a18, 0x141a1f];
const [LAMP, RED, VEST, BRIGHT] = [0xffefb8, 0xa32a1c, 0xc4501a, 0x8d8b84];

const SIDES = [
  [-1, LEFT_LEG, LEFT_ARM],
  [1, RIGHT_LEG, RIGHT_ARM],
] as const;

/** The frame that all of them stand in. `bulk` is how thick its plates are. */
function frame(b: UnitBlocks, bulk: number): UnitBlocks {
  b.on(TORSO)
    .box([0.5, 0.36, 0.1 * bulk], [0, 1.45, -0.2], OCHRE)
    .box([0.4, 0.14, 0.1 * bulk], [0, 1.22, -0.18], WORN)
    .box([0.42, 0.6, 0.2 * bulk], [0, 1.45, 0.3], WORN)
    .box([0.3, 0.12, 0.22 * bulk], [0, 1.52, 0.3], BROWN)
    .box([0.72, 0.09, 0.12], [0, 1.72, 0.24], STEEL);
  b.on(HEAD)
    .box([0.13, 0.08, 0.1], [0, 2.02, -0.17], DARK)
    .box([0.09, 0.05, 0.03], [0, 2.02, -0.23], LAMP);
  for (const [side, leg, arm] of SIDES) {
    b.on(leg)
      .box([0.1, 0.34, 0.16], [side * 0.29, 0.8, 0], STEEL)
      .on(leg + 1)
      .box([0.2, 0.32, 0.09 * bulk], [side * 0.2, 0.4, -0.12], OCHRE)
      .on(leg + 2)
      .box([0.2, 0.09, 0.38], [side * 0.22, 0.06, -0.04], DARK);
    b.on(arm)
      .box([0.24, 0.1 * bulk, 0.24], [side * 0.42, 1.74, 0.04], OCHRE)
      .on(arm + 1)
      .box([0.24, 0.1 * bulk, 0.18], [side * 0.72, 1.7, -0.02], WORN);
  }
  return b;
}

/** In a heavy frame with boxes over the shoulders, and with a gun like a crate. */
export const HAND: Gear = {
  without: [WEAPON],
  blocks() {
    const b = frame(new UnitBlocks(), 1.2);
    for (const side of [-1, 1]) {
      b.on(TORSO)
        .box([0.3, 0.3, 0.42], [side * 0.36, 1.92, 0.12], OCHRE)
        .box([0.24, 0.04, 0.34], [side * 0.36, 2.09, 0.12], "team")
        .hazard([0.3, 0.1, 0.02], [side * 0.36, 1.86, -0.1], 5);
    }
    b.on(WEAPON)
      .box([0.17, 0.25, 0.72], [0.01, 1.1, -1.42], WORN)
      .box([0.13, 0.12, 0.5], [0.01, 1.28, -1.36], DARK)
      .box([0.11, 0.24, 0.17], [0.01, 0.9, -1.66], DARK)
      .box([0.18, 0.08, 0.14], [0.01, 1.12, -1.72], OCHRE)
      .tube([0.01, 1.12, -1.78], [0.01, 1.12, -2.08], 0.062, STEEL)
      .tube([0.01, 1.12, -2.02], [0.01, 1.12, -2.14], 0.085, DARK);
    return b.finish();
  },
};

/** With a drill as long as they are, and a shield on it that they walk behind. */
export const DRILLER: Gear = {
  without: [WEAPON],
  blocks() {
    const b = frame(new UnitBlocks(), 1);
    b.on(HEAD)
      .box([0.34, 0.13, 0.4], [0, 2.02, 0.02], OCHRE)
      .box([0.4, 0.04, 0.14], [0, 1.97, -0.2], OCHRE);
    b.on(TORSO)
      .tube([-0.12, 1.2, 0.45], [-0.12, 1.8, 0.45], 0.1, RED)
      .tube([0.12, 1.2, 0.45], [0.12, 1.8, 0.45], 0.1, STEEL);
    b.on(WEAPON)
      .box([0.26, 0.28, 0.62], [0, 1.12, -1.3], OCHRE)
      .box([0.3, 0.1, 0.2], [0, 1.28, -1.12], "team")
      .tube([0, 1.12, -1.6], [0, 1.12, -1.95], 0.1, STEEL)
      // The shield stands across it, with a slit to see through.
      .box([0.92, 0.5, 0.05], [0, 0.98, -1.86], OCHRE)
      .box([0.92, 0.22, 0.05], [0, 1.52, -1.86], OCHRE)
      .box([0.3, 0.2, 0.05], [-0.31, 1.32, -1.86], WORN)
      .box([0.3, 0.2, 0.05], [0.31, 1.32, -1.86], WORN)
      .hazard([0.92, 0.12, 0.02], [0, 1.5, -1.9], 7)
      .hazard([0.92, 0.1, 0.02], [0, 0.8, -1.9], 7);
    b.on(BARRELS)
      .tube([0, 1.12, -1.95], [0, 1.12, -2.3], 0.17, STEEL, 6, 0.2)
      .tube([0, 1.12, -2.3], [0, 1.12, -2.72], 0.21, BRIGHT, 6, 0.03);
    for (let i = 0; i < 6; i++) {
      const [turn, way] = [(i * Math.PI) / 3, i % 2 ? -2.36 : -2.18];
      const spike = (out: number): Spot => [Math.sin(turn) * out, 1.12 + Math.cos(turn) * out, way];
      b.tube(spike(0.15), spike(0.3), 0.05, BRIGHT, 4, 0.012);
    }
    return b.finish();
  },
};

/** In a vest, with a crane over the head and a mask to weld with. */
export const RIGGER: Gear = {
  without: [WEAPON],
  blocks() {
    const b = frame(new UnitBlocks(), 0.9);
    b.on(HEAD)
      .box([0.27, 0.25, 0.05], [0, 1.86, -0.21], DARK)
      .box([0.17, 0.06, 0.02], [0, 1.9, -0.24], GLASS);
    b.on(TORSO)
      .box([0.52, 0.4, 0.09], [0, 1.44, -0.23], VEST)
      .box([0.08, 0.41, 0.1], [-0.15, 1.44, -0.235], BRIGHT)
      .box([0.08, 0.41, 0.1], [0.15, 1.44, -0.235], BRIGHT)
      .tube([-0.18, 1.1, 0.52], [-0.18, 1.72, 0.52], 0.11, RED)
      .tube([0.06, 1.1, 0.52], [0.06, 1.72, 0.52], 0.11, WORN)
      .box([0.34, 0.04, 0.3], [0, 1.8, 0.46], "team")
      // The crane: a post, an arm to the front, and a hook on its rope.
      .tube([0.28, 1.2, 0.42], [0.28, 2.45, 0.36], 0.055, OCHRE, 6)
      .tube([0.28, 2.42, 0.36], [0.2, 2.72, -0.75], 0.05, OCHRE, 6, 0.035)
      .tube([0.28, 2.0, 0.38], [0.24, 2.56, -0.2], 0.025, STEEL, 5)
      .tube([0.2, 2.7, -0.75], [0.2, 2.34, -0.75], 0.012, DARK, 4)
      .box([0.09, 0.14, 0.09], [0.2, 2.28, -0.75], RED);
    b.on(WEAPON)
      .box([0.13, 0.17, 0.42], [0.01, 1.08, -1.26], OCHRE)
      .box([0.08, 0.2, 0.1], [0.01, 0.93, -1.4], DARK)
      .tube([0.01, 1.08, -1.46], [0.01, 1.08, -1.78], 0.04, STEEL)
      .box([0.1, 0.1, 0.08], [0.01, 1.08, -1.62], DARK);
    return b.finish();
  },
};

/** Two tracks, each `half` a width from the middle. */
function tracks(b: UnitBlocks, half: number, wide: number, high: number, long: number): void {
  const [r, z] = [high / 2, long / 2 - high / 2];
  for (const side of [-half, half]) {
    b.box([wide, high, long - high], [side, r, 0], RUBBER);
    for (const end of [-z, z])
      b.tube([side - wide / 2, r, end], [side + wide / 2, r, end], r, RUBBER, 12);
    const out = side + Math.sign(side) * (wide / 2 + 0.02);
    for (let i = 0; i < 4; i++) {
      const at = -z + (2 * z * i) / 3;
      b.tube([out - 0.04, r, at], [out + 0.04, r, at], r * 0.62, i % 3 ? WORN : STEEL, 8);
    }
    b.box([wide + 0.08, 0.07, long * 0.8], [side, high + 0.05, 0], OCHRE);
  }
}

/** A small rig on tracks, with a thick tube and a tray of charges behind it. */
export function thrower(): Machine {
  const b = new UnitBlocks().on(HULL);
  tracks(b, 0.78, 0.4, 0.62, 2.7);
  b.box([1.2, 0.4, 2.3], [0, 0.62, 0], WORN)
    .box([1.3, 0.18, 0.9], [0, 0.88, 0.75], OCHRE)
    .box([0.5, 0.7, 0.55], [-0.62, 1.2, 0.1], OCHRE)
    .box([0.42, 0.06, 0.45], [-0.62, 1.58, 0.1], "team")
    .hazard([1.24, 0.2, 0.04], [0, 0.66, -1.17], 8);
  // Legs that keep it where it is when it throws.
  for (const x of [-1, 1])
    for (const z of [-1, 1])
      b.tube([x * 0.5, 0.75, z * 0.95], [x * 1.4, 0.12, z * 1.5], 0.07, STEEL, 6).tube(
        [x * 1.4, 0, z * 1.5],
        [x * 1.4, 0.1, z * 1.5],
        0.2,
        DARK,
        8,
      );
  for (let i = 0; i < 4; i++)
    b.tube([-0.42 + 0.28 * i, 1.13, 0.5], [-0.42 + 0.28 * i, 1.13, 1.1], 0.12, RED, 8);
  b.on(GUN)
    .tube([0.1, 0.95, 0.5], [0.1, 2.45, -0.95], 0.34, OCHRE, 10)
    .tube([0.1, 1.98, -0.5], [0.1, 2.12, -0.63], 0.38, DARK, 10)
    .tube([0.1, 2.36, -0.86], [0.1, 2.5, -1], 0.4, "team", 10)
    .tube([0.1, 2.49, -0.99], [0.1, 2.52, -1.01], 0.28, 0x0c0b09, 10)
    .tube([-0.25, 0.9, -0.5], [-0.2, 1.8, -0.4], 0.06, STEEL, 6)
    .tube([0.45, 0.9, -0.5], [0.4, 1.8, -0.4], 0.06, STEEL, 6);
  const rig: Rig = { ring: [0.1, 0.9, 0], muzzle: [0.1, 2.55, -1.2], kick: 0.25, wheels: [] };
  return { geometry: b.finish(), rig };
}

/** A dump truck on six wheels, with two guns on a mount in its bed. */
export function hauler(): Machine {
  const b = new UnitBlocks().on(HULL);
  b.box([1.5, 0.4, 5.8], [0, 0.95, 0.1], DARK)
    .box([2.3, 0.5, 1.7], [0, 1.2, -2.15], OCHRE)
    .box([2.1, 0.75, 1.25], [0, 1.8, -1.95], OCHRE)
    .box([1.8, 0.45, 0.06], [0, 1.9, -2.6], GLASS)
    .box([2.16, 0.4, 0.6], [0, 1.9, -2.05], GLASS)
    .box([1.5, 0.07, 0.9], [0, 2.21, -1.95], "team")
    .hazard([2.3, 0.28, 0.1], [0, 0.95, -3.04], 10)
    .box([0.2, 0.14, 0.06], [-0.8, 1.32, -3.03], LAMP)
    .box([0.2, 0.14, 0.06], [0.8, 1.32, -3.03], LAMP);
  // The bed is open at the top, and its sides lean outwards.
  b.box([2.1, 0.14, 4], [0, 1.28, 1.15], WORN);
  for (const side of [-1, 1]) {
    b.box([0.12, 0.8, 4.1], [side * 1.2, 1.65, 1.15], OCHRE, [0, 0, side * 0.2]);
    for (const z of [-0.5, 0.65, 1.8, 2.9])
      b.box([0.1, 0.8, 0.14], [side * 1.31, 1.62, z], WORN, [0, 0, side * 0.2]);
  }
  b.box([2.5, 0.8, 0.12], [0, 1.65, -0.9], OCHRE).box([2.4, 0.6, 0.12], [0, 1.55, 3.2], WORN);
  b.tube([0, 1.3, 1.1], [0, 2.1, 1.1], 0.42, DARK, 10);
  b.on(TURRET)
    .tube([0, 2.08, 1.1], [0, 2.2, 1.1], 0.75, STEEL, 12)
    .box([0.5, 0.6, 1.1], [0, 2.5, 1.25], WORN)
    .box([0.14, 0.75, 0.95], [-0.62, 2.55, 0.9], OCHRE)
    .box([0.14, 0.75, 0.95], [0.62, 2.55, 0.9], OCHRE)
    .box([1.38, 0.08, 0.6], [0, 2.96, 1.2], "team");
  for (const side of [-0.34, 0.34])
    b.on(GUN)
      .box([0.24, 0.28, 0.9], [side, 2.62, 0.75], DARK)
      .tube([side, 2.64, 0.35], [side, 2.64, -1.15], 0.065, STEEL)
      .tube([side, 2.64, -0.95], [side, 2.64, -1.2], 0.1, DARK);
  const wheels = [-2.05, 0.55, 2.15].flatMap((z, i) =>
    [-1.08, 1.08].map((x) => ({
      middle: [x, 0.66, z] as Spot,
      radius: 0.66,
      steers: i === 0,
    })),
  );
  wheels.forEach(({ middle: [x, y, z], radius }, i) => {
    const out = x + Math.sign(x) * 0.26;
    b.on(WHEELS + i)
      .tube([x - 0.24, y, z], [x + 0.24, y, z], radius, RUBBER, 12)
      .tube([out - 0.05, y, z], [out + 0.05, y, z], 0.34, WORN, 6);
  });
  const rig: Rig = { ring: [0, 2.1, 1.1], muzzle: [0, 2.64, -1.2], kick: 0.14, wheels };
  return { geometry: b.finish(), rig };
}

/** On tracks, with a cutter on a long arm, and a short gun beside that. */
export function roadheader(): Machine {
  const b = new UnitBlocks().on(HULL);
  tracks(b, 1.42, 0.66, 1.05, 5.2);
  b.box([2.2, 0.8, 4.6], [0, 0.95, 0.1], WORN)
    .box([3.1, 0.7, 3.2], [0, 1.62, 0.7], OCHRE)
    .box([1.25, 0.9, 1.5], [-0.8, 2.4, 0.9], OCHRE)
    .box([1.05, 0.4, 0.05], [-0.8, 2.52, 0.13], GLASS)
    .box([1.29, 0.4, 0.9], [-0.8, 2.52, 0.75], GLASS)
    .box([1.05, 0.08, 1.3], [-0.8, 2.89, 0.9], "team")
    .box([1.2, 0.07, 1.1], [0.75, 2, 1.55], "team")
    .box([0.9, 0.5, 0.6], [0.8, 2.15, 0.65], WORN)
    // It drags away behind it what it cuts in front.
    .box([0.9, 0.3, 2.3], [0, 1.5, 3.1], DARK, [0.28, 0, 0])
    .box([1.1, 0.12, 2.3], [0, 1.68, 3.1], WORN, [0.28, 0, 0]);
  b.box([3.3, 0.1, 1.2], [0, 0.42, -2.75], STEEL, [0.45, 0, 0])
    .hazard([3.3, 0.24, 0.08], [0, 0.3, -3.25], 12)
    .tube([-0.9, 1.5, -0.7], [0.9, 1.5, -0.7], 0.42, STEEL, 10);
  b.on(ARM)
    .box([0.75, 0.62, 2.1], [0, 1.65, -1.7], OCHRE, [0.12, 0, 0])
    .hazard([0.78, 0.2, 0.5], [0, 1.95, -1.6], 6)
    .tube([-0.36, 1.35, -0.9], [-0.36, 1.35, -2.3], 0.09, BRIGHT, 6)
    .tube([0.36, 1.35, -0.9], [0.36, 1.35, -2.3], 0.09, BRIGHT, 6)
    .box([0.45, 0.5, 0.9], [0, 1.45, -2.95], DARK);
  const [y, z] = [1.4, -3.6];
  b.on(DRUM).tube([-0.95, y, z], [0.95, y, z], 0.42, STEEL, 10);
  for (const x of [-0.62, 0.62]) b.tube([x - 0.3, y, z], [x + 0.3, y, z], 0.56, DARK, 10);
  for (let row = 0; row < 6; row++) {
    const x = -0.85 + 0.34 * row;
    for (let i = 0; i < 6; i++) {
      const turn = ((i + row / 2) * Math.PI) / 3;
      const at = (out: number): Spot => [x, y + Math.cos(turn) * out, z + Math.sin(turn) * out];
      b.tube(at(0.45), at(0.78), 0.085, BRIGHT, 4, 0.015);
    }
  }
  b.on(HULL).box([0.9, 0.5, 0.9], [1.12, 2.1, -0.4], WORN);
  b.on(TURRET).tube([1.12, 2.34, -0.4], [1.12, 2.44, -0.4], 0.5, STEEL, 10);
  b.box([0.75, 0.5, 0.85], [1.12, 2.68, -0.35], OCHRE);
  b.on(GUN)
    .tube([1.12, 2.7, -0.7], [1.12, 2.7, -1.75], 0.13, STEEL)
    .tube([1.12, 2.7, -1.5], [1.12, 2.7, -1.85], 0.19, DARK);
  const rig: Rig = {
    ring: [1.12, 2.4, -0.4],
    muzzle: [1.12, 2.7, -1.9],
    kick: 0.3,
    wheels: [],
    arm: { joint: [0, 1.6, -0.7], drum: [0, y, z] },
  };
  return { geometry: b.finish(), rig };
}
