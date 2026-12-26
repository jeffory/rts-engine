/**
 * Which ground is seen, for the minimap: warm light there, and shade over the
 * rest. Knows nothing about drawing.
 */

/** Red, green, blue and how much of it. */
const LIGHT = [246, 222, 176, 74] as const;
const SHADE = [8, 10, 14, 130] as const;
/** How much more light there is along the edge, and how wide that is. */
const RIM = 26;
const RIM_WIDTH = 0.22;

/** `seen` has two numbers for each cell, of which this needs the first. */
export function paintVeil(seen: Uint8Array, pixels: Uint8ClampedArray): void {
  for (let cell = 0, at = 0; at < pixels.length; cell++, at += 4) {
    const share = (seen[2 * cell] as number) / 255;
    const lit = share > 0.5;
    const [red, green, blue, most] = lit ? LIGHT : SHADE;
    const rim = Math.max(0, 1 - Math.abs(share - 0.5) / RIM_WIDTH);
    pixels[at] = red;
    pixels[at + 1] = green;
    pixels[at + 2] = blue;
    pixels[at + 3] = most * Math.abs(2 * share - 1) + (lit ? RIM * rim : 0);
  }
}
