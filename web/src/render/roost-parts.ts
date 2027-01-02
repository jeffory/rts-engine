/**
 * What the roost of the swarm consists of: a tree of bone that pushes up out of
 * its mound, and opens six arms from which flyers hang. Who owns it shows on
 * the claws at the ends of the arms. In metres around its middle.
 */

import { Vector3 } from "three";
import type { Design, Member } from "./guild-kit.ts";
import { shapeFrom } from "./guild-kit.ts";
import type { Point } from "./guild-shapes.ts";
import { step } from "./joints.ts";
import { type Corner, cutAt } from "./mesh-cut.ts";
import type { Shapes } from "./moving-model.ts";

/** The middle of its crown, where each arm begins, and how high its elbow is. */
const CROWN = { x: 0.19, z: 0.09, out: 0.85, y: 4.75, elbow: 5.9 };
/** Where the trunk breaks. */
const BREAKS_M = 2.1;
/** From back to right, in degrees, and how far out its elbow is. */
const ARMS: readonly (readonly [around: number, out: number])[] = [
  [13, 2.35],
  [63, 2.09],
  [117, 2.29],
  [184, 2.26],
  [248, 2.42],
  [300, 2.3],
];
/** The arm that each of them hangs on, and where its feet are. */
const FLYERS: readonly (readonly [arm: number, x: number, y: number, z: number])[] = [
  [0, 0.78, 5.58, 3.28],
  [5, -2.43, 5.63, 1.64],
  [1, 2.82, 5.63, 1.42],
  [4, -2.82, 5.41, -1.1],
  [2, 2.9, 5.39, -1.35],
  [3, 0.12, 5.69, -3.23],
  [3, 0.06, 5.69, -2.48],
];
/** Between these heights the claws take on the colour of their owner. */
const [BONE_M, PAINT_M] = [5.3, 4.8];
/** Until the trunk is up one looks into the mound, and sees its floor from inside. */
const MOUND = { floor: 0.08, rim: 3.3 };
/** The model shows its floor to the ground. This one shows it to the sky, and a little above the ground. */
function withFloor(mound: Corner[]): Corner[] {
  const all: Corner[] = [];
  for (let i = 0; i + 2 < mound.length; i += 3) {
    const face = mound.slice(i, i + 3);
    if (face.some(({ at }) => at.y > 0.02)) all.push(...face);
    else
      for (const corner of face.reverse()) {
        const { x, y, z } = corner.at;
        const at = new Vector3(x, Math.hypot(x, z) < MOUND.rim ? MOUND.floor : y, z);
        all.push({ ...corner, at, normal: new Vector3(0, 1, 0) });
      }
  }
  return all;
}
const painted = (y: number): number => 1 - step(PAINT_M, BONE_M, y);

interface Way {
  out: (far: number, y: number) => Point;
  /** About an axis that lies across the arm, and along it. Positive is outwards and down. */
  tips: (degrees: number) => Point;
  rolls: (degrees: number) => Point;
}
function wayOf(around: number): Way {
  const angle = (around * Math.PI) / 180;
  const [x, z] = [Math.sin(angle), Math.cos(angle)];
  return {
    out: (far, y) => [CROWN.x + far * x, y, CROWN.z + far * z],
    tips: (degrees) => [degrees * z, 0, -degrees * x],
    rolls: (degrees) => [degrees * x, 0, degrees * z],
  };
}

function members(shapes: Shapes): Member[] {
  const { below: stump, above: trunk } = cutAt(shapeFrom(shapes, "trunk"), "y", BREAKS_M, 0.4);
  const arms = ARMS.map(([around], i): Member => {
    const { out, tips } = wayOf(around);
    return {
      ...{ name: `arm ${i}`, on: "trunk", plain: shapeFrom(shapes, `arm-${i}`) },
      ...{ starts: 0.4 + 0.02 * ((i * 5) % 6), lasts: 0.16 },
      // They stand close together like the fingers of a hand, which opens.
      arrives: { about: out(CROWN.out, CROWN.y), turn: tips(-48), grows: [0.3, 0.3, 0.3] },
    };
  });
  const claws = ARMS.map(([around, far], i): Member => {
    const { out, tips, rolls } = wayOf(around);
    const elbow = out(far, CROWN.elbow);
    const side = i % 2 ? 1 : -1;
    const [slidesX, , slidesZ] = tips(0.3);
    return {
      name: `claw ${i}`,
      painted: [
        {
          // Their tips are dark, and paint is only as light as what it lies on.
          corners: shapeFrom(shapes, `claw-${i}`).map((corner) => ({
            ...corner,
            shade: 1 + 0.6 * painted(corner.at.y),
          })),
          fades: painted,
        },
      ],
      ...{ starts: 0.6 + 0.022 * ((i * 5) % 6), lasts: 0.14 },
      arrives: { about: elbow, turn: tips(96), grows: [0.1, 0.1, 0.1] },
      // It comes to lie on its side below.
      falls: {
        ...{ about: elbow, turn: rolls(side * (82 + 5 * (i % 3))) },
        drop: [slidesZ * side, 0.55 + 0.1 * (i % 3) - CROWN.elbow, -slidesX * side],
        ...{ seconds: 1, late: 1.1 },
      },
      runs: { by: "seconds", sways: tips(1.1), about: elbow, pace: 0.7, beat: 1.7 * i },
    };
  });
  const flyers = FLYERS.map(([arm, x, y, z], i): Member => {
    const { tips } = wayOf(ARMS[arm]?.[0] ?? 0);
    const [outX, , outZ] = [x / Math.hypot(x, z), 0, z / Math.hypot(x, z)];
    const feet: Point = [x, y, z];
    return {
      ...{ name: `flyer ${i}`, plain: shapeFrom(shapes, `flyer-${i}`) },
      ...{ starts: 0.84 + 0.016 * i, lasts: 0.05 },
      arrives: { about: feet, turn: tips(-35), grows: [0.3, 0.3, 0.3] },
      // It does not fall, but flies away.
      falls: {
        ...{ about: feet, turn: tips(-150), drop: [6 * outX, 5 + 0.5 * (i % 3), 6 * outZ] },
        ...{ flat: [0, 0, 0], slow: 1.3, seconds: 1.3, along: `claw ${arm}` },
      },
      runs: { by: "seconds", sways: [5, 0, 4], about: feet, pace: 1.1 + 0.13 * i, beat: 2.3 * i },
    };
  });
  return [
    {
      ...{ name: "mound", plain: withFloor(shapeFrom(shapes, "mound")), starts: 0.006, lasts: 0.3 },
      arrives: { about: [0, 0, 0], grows: [0.15, 0.3, 0.15] },
    },
    {
      ...{ name: "trunk", plain: trunk, stump, leans: [-4, 0, 7], starts: 0.05, lasts: 0.42 },
      arrives: { about: [0, 0, 0], from: [0, -5.3, 0], turn: [0, 50, 0], grows: [0.7, 1, 0.7] },
      falls: {
        ...{ about: [0.5, BREAKS_M, 0], turn: [9, 0, -96], drop: [0.4, 0.75 - BREAKS_M, 0] },
        ...{ holds: 0.6, seconds: 2.1, slow: 2.6, late: 1.5 },
      },
    },
    ...arms,
    ...claws,
    ...flyers,
  ];
}

export const ROOST: Design = {
  ...{ footprint: [9, 9], members },
  lands: [{ ruined: 0.57, x: 3, z: 0.3, wide: 7 }],
  swells: { rim: 3.95, heap: 0.25, spreads: 0.3 },
};
