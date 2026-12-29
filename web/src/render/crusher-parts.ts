/**
 * What the crusher of the mining guild consists of: a hopper full of ore on a
 * frame, the machine below it with a flywheel at each end, and a belt that
 * takes what has been crushed to a cart. Everything stands around the tower,
 * which is not in the middle.
 */

import {
  type Fall,
  lamp,
  type Member,
  type Painted,
  placed,
  plate,
  type Ride,
  SLAB_TOP,
  shapeFrom,
  slab,
} from "./guild-kit.ts";
import {
  block,
  CART,
  FLOOR,
  flywheel,
  HOPPER,
  heapOfOre,
  IRON,
  OCHRE,
  type Point,
  panel,
  RUST,
  rock,
  rod,
} from "./guild-shapes.ts";
import { type Corner, cutAt } from "./mesh-cut.ts";
import type { Shapes } from "./moving-model.ts";

/** The middle of the tower. */
const [X, Z] = [-2.5, 0];
const FLOOR_Y = 4.2;
/** Half as wide as the hopper is below, where it gets steeper, and at its rim, and how high that is. */
const [NECK, SHOULDER, RIM] = [
  { out: 1.2, y: FLOOR_Y + 0.25 },
  { out: 2.6, y: 6.05 },
  { out: 2.85, y: 6.85 },
];
/** Where the belt begins and ends, and how wide it is. */
const [BELT_TOP, BELT_END, BELT_WIDE] = [{ x: 0.05, y: 4.75 }, { x: 3.85, y: 2.75 }, 1.05];
/** The cart: its middle, its size, and how high its bottom is. */
const CART_AT = { x: 4.55, wide: 2.5, high: 1.75, deep: 3.1, y: SLAB_TOP + 0.2 };
const AXLE = 2.1;
/** Half as long as the painted part of the hopper's rim. */
const BAND = 1.7;

/** A point beside the tower: so far out on one of its four sides, and so far along that. */
function beside(side: number, out: number, y: number, along: number): Point {
  const [x, z] = [
    [out, along],
    [-along, out],
    [-out, -along],
    [along, -out],
  ][side] as [number, number];
  return [X + x, y, Z + z];
}
/** Turned so many degrees to the outside there. */
const outwards = (side: number, degrees: number): Point =>
  side % 2 === 0
    ? [0, 0, side === 0 ? -degrees : degrees]
    : [side === 1 ? degrees : -degrees, 0, 0];

function hopper(side: number): Member {
  const across = (out: number, y: number, along: number) => beside(side, out, y, along);
  const seen = [5.8, 3] as const;
  const plain: Corner[] = [
    ...panel(
      [
        across(NECK.out, NECK.y, NECK.out),
        across(NECK.out, NECK.y, -NECK.out),
        across(SHOULDER.out, SHOULDER.y, -SHOULDER.out),
        across(SHOULDER.out, SHOULDER.y, SHOULDER.out),
      ],
      ...([HOPPER, seen, { above: 0 }] as const),
    ),
    ...panel(
      [
        across(SHOULDER.out, SHOULDER.y, SHOULDER.out),
        across(SHOULDER.out, SHOULDER.y, -SHOULDER.out),
        across(RIM.out, RIM.y, -RIM.out),
        across(RIM.out, RIM.y, RIM.out),
      ],
      ...([HOPPER, seen, { above: 2.13 }] as const),
    ),
  ];
  for (const along of [-0.62, 0, 0.62]) {
    plain.push(
      ...rod(
        across(NECK.out + 0.14, NECK.y, along * NECK.out),
        across(SHOULDER.out - 0.04, SHOULDER.y - 0.21, along * SHOULDER.out),
        ...([[0.12, 0.12], OCHRE, { sides: 3, shade: 0.7 }] as const),
      ),
    );
  }
  const rim = block(
    side % 2 ? [2 * RIM.out + 0.3, 0.2, 0.3] : [0.3, 0.2, 2 * RIM.out - 0.3],
    across(RIM.out, RIM.y - 0.12, 0),
    ...([OCHRE, { shade: 0.85 }] as const),
  );
  const { below: stump, above } = cutAt(plain, "y", 5.35, 0.35);
  // In the colour of the player, between the seams.
  const at = (up: number, along: number) => {
    const out = SHOULDER.out + (RIM.out - SHOULDER.out) * up + 0.03;
    return across(out, SHOULDER.y + (RIM.y - SHOULDER.y) * up, along);
  };
  const band = [at(0.12, BAND), at(0.12, -BAND), at(0.86, -BAND), at(0.86, BAND)];
  const [x, , z] = at(0.5, 0);
  const painted: Painted = {
    corners: panel(band, HOPPER, seen, { above: 2.2 }),
    // Paint wears off towards its ends, not up or down.
    ends: side % 2 ? [x, z, BAND, 40] : [x, z, 40, BAND],
  };
  return {
    ...{ name: `hopper ${side}`, on: "platform", starts: 0.5 + 0.05 * ((side * 2) % 5) },
    ...{ plain: [...above, ...rim], painted: [painted], stump },
    leans: outwards(side, 34),
    // It is pulled up folded, and opens.
    arrives: { about: across(NECK.out, NECK.y, 0), turn: outwards(side, -44) },
    falls: {
      ...{ about: across(2, 5.35, 0), turn: outwards(side, 96 + 9 * (side % 3)) },
      ...{ drop: [0, 0, 0], seconds: 1, slow: 2.4 },
    },
  };
}

/** One of the two frames that carry everything, and what stiffens it. */
function legs(side: number, starts: number): Member {
  const at = (along: number, y: number, out = 2) => beside(side, out, y, along);
  return {
    ...{ name: `legs ${side}`, starts },
    plain: [
      ...[-2, 2].flatMap((along) => [
        ...rod(at(along, SLAB_TOP), at(0.96 * along, FLOOR_Y, 1.92), [0.36, 0.36], OCHRE, {
          shade: 0.55,
        }),
        ...block([0.8, 0.22, 0.8], at(along, SLAB_TOP), RUST, { narrows: 0.06 }),
      ]),
      ...rod(at(-2, FLOOR_Y - 0.35), at(2, FLOOR_Y - 0.35), [0.26, 0.3], OCHRE, { shade: 0.6 }),
      ...rod(at(-2, 2.5), at(2, 2.5), [0.18, 0.22], RUST),
      ...rod(at(-1.95, 2.5), at(0, FLOOR_Y - 0.4), [0.14, 0.14], RUST, { sides: 3 }),
      ...rod(at(1.95, 2.5), at(0, FLOOR_Y - 0.4), [0.14, 0.14], RUST, { sides: 3 }),
    ],
    arrives: { about: at(0, SLAB_TOP), turn: outwards(side, side === 0 ? -86 : 86) },
    falls: {
      ...{ about: at(0, SLAB_TOP), turn: outwards(side, side === 0 ? 24 : 38), drop: [0, 0, 0] },
      ...{ flat: [1, 0.42, 1.06], holds: 0.8, seconds: 1.1 },
    },
  };
}

/** One side of the walkway. The one with the belt has a gap. */
function railing(side: number, starts: number): Member {
  const at = (along: number, y: number) => beside(side, 2.62, y, along);
  const rail = (from: Point, to: Point) => rod(from, to, [0.07, 0.07], OCHRE, { sides: 3 });
  const spans = side === 0 ? [[-2.6, -0.8] as const, [0.8, 2.6] as const] : [[-2.6, 2.6] as const];
  return {
    ...{ name: `railing ${side}`, on: "platform", starts },
    plain: spans.flatMap(([from, to]) => [
      ...rail(at(from, FLOOR_Y + 1.05), at(to, FLOOR_Y + 1.05)),
      ...rail(at(from, FLOOR_Y + 0.6), at(to, FLOOR_Y + 0.6)),
      ...[from, (from + to) / 2, to].flatMap((along) =>
        rail(at(along, FLOOR_Y + 0.1), at(along, FLOOR_Y + 1.08)),
      ),
    ]),
    arrives: { about: at(0, FLOOR_Y + 0.15), turn: outwards(side, 88) },
    falls: {
      ...{ about: at(0, FLOOR_Y + 0.15), turn: outwards(side, 112 + 20 * (side % 2)) },
      ...{ drop: [0, 0, 0], seconds: 0.8 },
    },
  };
}

/** From the top of the belt to its end, and to the side of it. */
function alongBelt(share: number, up = 0, z = 0): Point {
  const [dx, dy] = [BELT_END.x - BELT_TOP.x, BELT_END.y - BELT_TOP.y];
  const long = Math.hypot(dx, dy);
  return [
    BELT_TOP.x + share * dx - (up * dy) / long,
    BELT_TOP.y + share * dy + (up * dx) / long,
    Z + z,
  ];
}

function belt(): Member {
  const half = BELT_WIDE / 2;
  const plain: Corner[] = [];
  const strip = (up: number, shade: number, below = false) => {
    const four = [
      alongBelt(0, up, half),
      alongBelt(1, up, half),
      alongBelt(1, up, -half),
      alongBelt(0, up, -half),
    ];
    plain.push(...panel(below ? four.toReversed() : four, RUST, [6, 3], { above: 0, shade }));
  };
  strip(0, 0.5);
  strip(-0.26, 0.35, true);
  for (const share of [0, 1]) {
    plain.push(
      ...rod(alongBelt(share, -0.13, -half), alongBelt(share, -0.13, half), [0.26, 0.26], RUST, {
        ...{ sides: 7, shade: 0.55 },
      }),
    );
  }
  for (const z of [-half - 0.1, half + 0.1]) {
    plain.push(
      ...rod(alongBelt(-0.02, -0.02, z), alongBelt(1.02, -0.02, z), [0.12, 0.2], OCHRE, {
        shade: 0.75,
      }),
      ...rod(alongBelt(0, -0.55, z), alongBelt(0.94, -0.55, z), [0.09, 0.09], IRON, { sides: 3 }),
    );
    for (let i = 0; i < 6; i++) {
      plain.push(
        ...rod(
          alongBelt(i / 6.4, i % 2 ? -0.08 : -0.55, z),
          alongBelt((i + 1) / 6.4, i % 2 ? -0.55 : -0.08, z),
          ...([[0.07, 0.07], IRON, { sides: 3 }] as const),
        ),
      );
    }
  }
  const [foot] = [alongBelt(0.62, -0.5)];
  for (const z of [-half, half]) {
    plain.push(
      ...rod([foot[0], SLAB_TOP, 1.3 * z], [foot[0], foot[1], z], [0.16, 0.16], IRON, {
        sides: 3,
      }),
    );
  }
  return {
    ...{ name: "belt", starts: 0.76, plain },
    // It is pushed out from under the hopper.
    arrives: { about: alongBelt(0), grows: [0.05, 0.05, 1] },
    falls: {
      ...{ about: alongBelt(1), turn: [0, 6, 44], drop: [0.1, -0.5, 0.2] },
      ...{ holds: 0.45, seconds: 1, slow: 2.4 },
    },
  };
}

/** The railing beside the belt. */
function guard(): Member {
  const z = -BELT_WIDE / 2 - 0.12;
  const rail = (from: Point, to: Point) => rod(from, to, [0.06, 0.06], OCHRE, { sides: 3 });
  return {
    ...{ name: "guard", on: "belt", starts: 0.84 },
    plain: [
      ...rail(alongBelt(0.03, 0.85, z), alongBelt(0.95, 0.85, z)),
      ...rail(alongBelt(0.03, 0.45, z), alongBelt(0.95, 0.45, z)),
      ...[0.03, 0.26, 0.49, 0.72, 0.95].flatMap((share) =>
        rail(alongBelt(share, 0, z), alongBelt(share, 0.87, z)),
      ),
    ],
    arrives: { about: alongBelt(0.5, 0, z), turn: [-86, 0, 0] },
    falls: {
      ...{ about: alongBelt(0.5, 0, z), turn: [-104, 0, 0], drop: [0, 0, 0], seconds: 0.7 },
    },
  };
}

const CLODS = 7;
/** One of the clods on the belt. It comes out of the chute, and drops into the cart. */
function clod(i: number): Member {
  const start = alongBelt(-0.12, 0.05);
  const end = alongBelt(1, 0.18);
  const ride: Ride = {
    ahead: i / CLODS,
    lasts: 7.7,
    stops: [
      [0, start],
      [0.09, alongBelt(0.02, 0.16)],
      [0.8, end],
      [0.86, [end[0] + 0.3, end[1] - 0.3, end[2]]],
      [0.92, [end[0] + 0.42, SLAB_TOP + 1.3, end[2]]],
      [1, [end[0] + 0.42, SLAB_TOP + 1.2, end[2]]],
    ],
  };
  const side = 0.2 * (((i * 3) % 5) / 2 - 1);
  return {
    ...{ name: `clod ${i}`, on: "belt", starts: 0.95 },
    plain: [
      ...rock([start[0], start[1], start[2] + side], 0.3, i),
      ...rock([start[0] - 0.3, start[1] + 0.05, start[2] - 1.6 * side], 0.2, i + 20),
    ],
    arrives: { about: start },
    runs: { by: "turned", rides: ride },
  };
}

function cart(): Member {
  const { x, wide, high, deep, y } = CART_AT;
  const [w, d] = [wide / 2, deep / 2];
  const at = (dx: number, up: number, dz: number): Point => [x + dx * w, y + up, Z + dz * d];
  const corners = [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, -1],
  ] as const;
  const plain = corners.flatMap(([ax, az], i): Corner[] => {
    const [bx, bz] = corners[(i + 1) % 4] ?? [0, 0];
    const four = [at(ax, 0, az), at(bx, 0, bz), at(bx, high, bz), at(ax, high, az)];
    return panel(four, CART, [i % 2 ? deep : wide, high], { above: 0 });
  });
  for (const z of [-0.62, 0.62]) {
    plain.push(...block([wide * 0.9, 0.24, 0.3], at(0, -0.22, z), IRON));
  }
  const top = y + high;
  for (const side of [-1, 1]) {
    plain.push(
      ...block([wide + 0.2, 0.12, 0.2], [x, top - 0.04, Z + side * d], OCHRE, { shade: 0.9 }),
      ...block([0.2, 0.12, deep - 0.2], [x + side * w, top - 0.04, Z], OCHRE, { shade: 0.9 }),
    );
  }
  return {
    ...{ name: "cart", starts: 0.66, plain },
    arrives: { about: [x, SLAB_TOP, Z], from: [0, 0, 2.4] },
    falls: {
      ...{ about: [x + w, SLAB_TOP, Z + d], turn: [7, 4, -9], drop: [0.1, -0.12, 0.1] },
      seconds: 0.7,
    },
  };
}

export function crusher(shapes: Shapes): Member[] {
  const machine = placed(shapeFrom(shapes, "crusher"), [1, 1, 1], [X, SLAB_TOP, Z]);
  const wheelAt = 3.25;
  const wheels = [1, -1].map((side): Member => {
    const z = Z + side * wheelAt;
    const falls: Fall =
      side > 0
        ? {
            about: [X, SLAB_TOP, z],
            turn: [76, 0, 8],
            drop: [0.5, 0.12, 0.1],
            holds: 1,
            seconds: 1.3,
          }
        : {
            about: [X, SLAB_TOP, z],
            turn: [15, 0, 6],
            drop: [0, -0.1, 0],
            holds: 1.4,
            seconds: 0.9,
          };
    return {
      ...{ name: `wheel ${side}`, starts: side > 0 ? 0.3 : 0.36 },
      plain: flywheel([X, AXLE, z], 1.72, 0.5),
      // It is pushed onto its axle.
      arrives: { about: [X, SLAB_TOP, z], from: [0, 0, 1.1 * side] },
      falls: { ...falls, slow: 2.6 },
      runs: { by: "turned", spins: [0, 0, 64], about: [X, AXLE, z] },
    };
  });
  const chute = block([1.1, 0.95, 1.5], [X + 2.35, FLOOR_Y + 0.2, Z], OCHRE, {
    ...{ narrows: 0.12, shade: 0.6 },
  });
  return [
    // What waits to be fetched stands on the painted part.
    { ...slab(12, 10), painted: [plate([4.6, 0.02, 2.5], [3.1, SLAB_TOP, 3.3], FLOOR)] },
    {
      ...{ name: "machine", plain: machine, starts: 0.08 },
      // In one piece, from the side that is still open.
      arrives: { about: [X, SLAB_TOP, Z], from: [-2.2, 0, 0] },
      falls: {
        ...{ about: [X, SLAB_TOP, Z], turn: [2, 0, 5], drop: [0, -0.15, 0] },
        ...{ flat: [1.04, 0.68, 1.04], holds: 1.2, seconds: 0.8 },
      },
    },
    legs(2, 0.17),
    legs(0, 0.23),
    ...wheels,
    {
      ...{ name: "platform", starts: 0.42 },
      plain: [
        ...block([5.4, 0.22, 5.4], [X, FLOOR_Y, Z], OCHRE, { shade: 0.72 }),
        // The lower half of the hopper hangs in it, and ends in the machine.
        ...block([2, 1.35, 2], [X, FLOOR_Y - 1.35, Z], OCHRE, { shade: 0.62, open: true }),
        ...block([2 * NECK.out + 0.2, 0.3, 2 * NECK.out + 0.2], [X, FLOOR_Y + 0.2, Z], RUST),
        ...chute,
      ],
      // It is pushed up between the frames.
      arrives: { about: [X, FLOOR_Y, Z], grows: [0.62, 1, 0.62], from: [0, -1.4, 0] },
      falls: {
        ...{ about: [X, FLOOR_Y, Z], turn: [7, 9, -12], drop: [0.45, -2.35, 0.2] },
        ...{ holds: 0.9, seconds: 1.1, slow: 2.4 },
      },
    },
    ...[0, 1, 2, 3].map(hopper),
    railing(1, 0.72),
    railing(3, 0.74),
    railing(2, 0.79),
    railing(0, 0.81),
    {
      ...{ name: "ore", on: "platform", starts: 0.87 },
      // Steep enough to stay there when a wall is gone.
      plain: heapOfOre([X, 5.5, Z], 4.1, 1.75, 22),
      // It fills up.
      arrives: { about: [X, 5.2, Z], grows: [0.45, 0.05, 0.45], from: [0, -0.5, 0] },
      falls: {
        ...{ about: [X, 5.5, Z], turn: [0, 20, 0], drop: [0.2, -0.95, 0.1] },
        ...{ flat: [1.45, 0.6, 1.45], holds: 1.3, seconds: 1 },
      },
    },
    cart(),
    belt(),
    guard(),
    {
      ...{ name: "heap", on: "cart", starts: 0.9 },
      plain: heapOfOre([CART_AT.x, CART_AT.y + 1.2, Z], 2.45, 0.6, 7),
      arrives: { about: [CART_AT.x, SLAB_TOP + 1, Z], grows: [0.6, 0.05, 0.6] },
    },
    ...Array.from({ length: CLODS }, (_, i) => clod(i)),
    lamp("lamp 0", 5.4, -4.4, 3.6, 0.92),
    lamp("lamp 1", -5.4, 4.4, 2.8, 0.94),
  ];
}
