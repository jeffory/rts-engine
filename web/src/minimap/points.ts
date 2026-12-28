/** The points of a match on the map in the corner, and where the enemy's base is. */

import { HEXAGON, outline } from "../icons.ts";
import type { PointView, Whose } from "../match/stand.ts";

const [LINE, AMBER, RED, DARK] = ["#f6f1e2", "#ffb52e", "#ff7146", "#0d0b06"] as const;
/** Half of a sign, in pixels of the page, and how much larger those are that bring more. */
const [HALF, LARGER] = [8.5, 1.25];
/** The drawings of the signs are so many units wide and high. */
const UNITS = 24;
const [EDGE, RIM, RING_PX] = [5, 1.9, 1.8];
/** What was there before is still there, but weaker. */
const [WEAK, DIM] = [0.45, 0.35];

const colourOf = (whose: Whose | undefined): string => (whose === "theirs" ? RED : LINE);

let drawings: Readonly<Record<Whose | "point", Path2D>> | undefined;
const paths = () => {
  drawings ??= {
    ours: new Path2D(outline("crate")),
    theirs: new Path2D(outline("fang")),
    point: new Path2D(HEXAGON),
  };
  return drawings;
};

/** The same signs as over the field. Whoever takes one fills it from below. */
export function drawPoints(
  context: CanvasRenderingContext2D,
  points: readonly PointView[],
  scale: number,
  px: number,
  bright: boolean,
): void {
  const least = Math.min(...points.map(({ income }) => income));
  for (const point of points) {
    const size = point.income > least ? LARGER : 1;
    context.save();
    context.translate(point.x * scale, point.z * scale);
    drawSign(context, point, (HALF * size * px * 2) / UNITS, bright);
    // What needs somebody now has a ring that blinks, like units under fire.
    if (bright && (point.foughtOver || point.taker === "theirs")) {
      context.beginPath();
      context.arc(0, 0, (HALF * size + 4) * px, 0, 2 * Math.PI);
      context.lineWidth = RING_PX * px;
      context.strokeStyle = RED;
      context.stroke();
    }
    context.restore();
  }
}

function drawSign(
  context: CanvasRenderingContext2D,
  { owner, taker, share, foughtOver }: PointView,
  scale: number,
  bright: boolean,
): void {
  const all = paths();
  /** Only what lies in a part of the sign, given by its corners from 0 to 1. */
  const fill = (whose: Whose, colour: string, light: number, ...corners: number[]) => {
    const [x0 = 0, y0 = 0, x1 = 1, y1 = 1] = corners;
    context.save();
    context.beginPath();
    context.rect(UNITS * x0, UNITS * y0, UNITS * (x1 - x0), UNITS * (y1 - y0));
    context.clip();
    context.globalAlpha = light;
    context.fillStyle = colour;
    context.fill(all[whose]);
    context.restore();
  };
  context.save();
  context.scale(scale, scale);
  context.translate(-UNITS / 2, -UNITS / 2);
  context.lineJoin = "round";
  context.fillStyle = context.strokeStyle = DARK;
  context.lineWidth = EDGE;
  context.stroke(all.point);
  context.fill(all.point);
  if (foughtOver) {
    fill("ours", LINE, bright ? 1 : DIM, 0, 0, 0.5, 1);
    fill("theirs", RED, bright ? DIM : 1, 0.5, 0, 1, 1);
  } else if (taker) {
    if (owner) fill(owner, colourOf(owner), WEAK, 0, 0, 1, 1 - share);
    fill(taker, taker === "ours" ? AMBER : RED, 1, 0, 1 - share, 1, 1);
  } else if (owner) fill(owner, colourOf(owner), 1);
  if (!owner || taker || foughtOver) {
    context.lineWidth = RIM;
    context.strokeStyle = colourOf(taker === "theirs" && bright ? taker : owner);
    context.stroke(all.point);
  }
  context.restore();
}

/** A cross in a square, until the building itself is seen. */
export function drawBase(
  context: CanvasRenderingContext2D,
  { x, z }: { x: number; z: number },
  scale: number,
  px: number,
): void {
  const [atX, atZ, half] = [x * scale, z * scale, 6 * px];
  context.beginPath();
  context.rect(atX - half, atZ - half, 2 * half, 2 * half);
  context.moveTo(atX - half, atZ - half);
  context.lineTo(atX + half, atZ + half);
  context.moveTo(atX + half, atZ - half);
  context.lineTo(atX - half, atZ + half);
  context.lineWidth = 3.6 * px;
  context.strokeStyle = DARK;
  context.stroke();
  context.lineWidth = 1.6 * px;
  context.strokeStyle = RED;
  context.stroke();
}
