/** Outlines on the minimap: how far the selected units can shoot. */

import { NUMBERS, type Reaches } from "../ranges/reaches.ts";

/** In pixels of the page. */
const LINE = 1.4;

/**
 * Draws one line round everything that somebody can reach, and a weaker one
 * round what is too close for a mortar. `scale` is in real pixels for each metre
 * and `px` for each pixel of the page. The layer is wiped for it.
 */
export function outline(
  layer: CanvasRenderingContext2D,
  reaches: Reaches,
  scale: number,
  px: number,
  colour: string,
): void {
  const { width, height } = layer.canvas;
  layer.globalCompositeOperation = "source-over";
  layer.clearRect(0, 0, width, height);
  layer.lineWidth = 2 * LINE * px;
  layer.strokeStyle = colour;
  layer.beginPath();
  trace(layer, reaches, scale, false);
  layer.stroke();
  // What is left of all these edges is on the outside.
  layer.globalCompositeOperation = "destination-out";
  layer.fill();

  let close = false;
  layer.beginPath();
  for (let i = 0; i < reaches.count; i++) {
    const [x = 0, z = 0, , least = 0] = reaches.numbers.subarray(NUMBERS * i, NUMBERS * i + 4);
    if (least === 0) continue;
    close = true;
    layer.moveTo((x + least) * scale, z * scale);
    layer.arc(x * scale, z * scale, least * scale, 0, 2 * Math.PI);
  }
  if (!close) return;
  layer.globalCompositeOperation = "source-over";
  layer.globalAlpha = 0.5;
  layer.stroke();
  layer.globalAlpha = 1;
  layer.globalCompositeOperation = "destination-out";
  layer.beginPath();
  trace(layer, reaches, scale, true);
  layer.fill();
}

/** All of them, or only those of weapons that cannot hit what is close. */
function trace(
  layer: CanvasRenderingContext2D,
  { count, numbers }: Reaches,
  scale: number,
  onlyFar: boolean,
): void {
  for (let i = 0; i < count; i++) {
    const at = NUMBERS * i;
    const x = (numbers[at] ?? 0) * scale;
    const z = (numbers[at + 1] ?? 0) * scale;
    const range = (numbers[at + 2] ?? 0) * scale;
    const least = (numbers[at + 3] ?? 0) * scale;
    const half = numbers[at + 6] ?? 0;
    if (onlyFar && least === 0) continue;
    // A canvas counts angles from the east.
    const way = Math.atan2(numbers[at + 5] ?? 0, numbers[at + 4] ?? 0);
    const [from, to] = [way - half, way + half];
    // From the middle of one side all the way round to it. `closePath` looks at
    // everything drawn before, so with 400 of them it took ten times as long.
    const middle = (least + range) / 2;
    const [sideX, sideZ] = [x + Math.cos(from) * middle, z + Math.sin(from) * middle];
    layer.moveTo(sideX, sideZ);
    layer.arc(x, z, range, from, to);
    // Back the other way round, which is what makes a hole of it.
    if (least > 0) layer.arc(x, z, least, to, from, true);
    else layer.lineTo(x, z);
    layer.lineTo(sideX, sideZ);
  }
}
