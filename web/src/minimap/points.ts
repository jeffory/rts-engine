/** The points of a match on the map in the corner, and where the enemy's base is. */

import type { PointView } from "../match/stand.ts";

const [LINE, RED, DARK] = ["#f6f1e2", "#ff7146", "#0d0b06"] as const;
/** Half of the sign, in pixels of the page. */
const [HALF, RING] = [5.5, 9];
const colourOf = (whose: PointView["owner"]): string =>
  whose === undefined ? DARK : whose === "ours" ? LINE : RED;

/**
 * A square on its point: empty while nobody has it. A ring around it closes
 * while somebody takes it, and blinks while two fight over it.
 */
export function drawPoints(
  context: CanvasRenderingContext2D,
  points: readonly PointView[],
  scale: number,
  px: number,
  bright: boolean,
): void {
  for (const { x, z, owner, taker, share, foughtOver } of points) {
    const [atX, atZ, half] = [x * scale, z * scale, HALF * px];
    context.beginPath();
    context.moveTo(atX, atZ - half);
    context.lineTo(atX + half, atZ);
    context.lineTo(atX, atZ + half);
    context.lineTo(atX - half, atZ);
    context.closePath();
    context.lineWidth = 4 * px;
    context.strokeStyle = DARK;
    context.stroke();
    context.lineWidth = 1.5 * px;
    context.strokeStyle = owner === "theirs" ? RED : LINE;
    context.stroke();
    context.fillStyle = colourOf(owner);
    context.fill();
    if (!taker && !(foughtOver && bright)) continue;
    context.beginPath();
    const [from, whole] = [-Math.PI / 2, 2 * Math.PI];
    context.arc(atX, atZ, RING * px, from, from + whole * (foughtOver ? 1 : share));
    context.lineWidth = 2.2 * px;
    context.strokeStyle = foughtOver || taker === "theirs" ? RED : LINE;
    context.stroke();
  }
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
