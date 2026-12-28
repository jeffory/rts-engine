/**
 * What those who dig for a living look like until they have models: work frames
 * over the bodies of others. They face -z.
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

const [OCHRE, WORN, BROWN] = [0xb09240, 0x8a7439, 0x64503a];
const [STEEL, DARK, GLASS] = [0x5a5852, 0x2b2924, 0x141a1f];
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
