/** Paints a part of a model in its picture. What was there still shows, as light and dark. */

import type { vec3 } from "@gltf-transform/core";
import sharp from "sharp";
import { Triangle, Vector3 } from "three";
import type { Part } from "./model-parts.ts";
import { eachPixel } from "./pixels.ts";

export interface Coat {
  /** Like `#c09040`. */
  colour: string;
  /** Where, in metres: from the middle to each side, along z, and in height. */
  across: number;
  along: readonly [number, number];
  height: readonly [number, number];
  /** Only what has one of these colours, in degrees around the wheel. */
  hues?: readonly [number, number];
  /** Also where there is only a little of that colour. */
  faint?: true;
  /** Only what faces backwards. It gets a dark edge, like a plate that is screwed on. */
  plate?: true;
}

/** Pixels beyond an edge, for when the picture is seen smaller. */
const MARGIN = 1.5;
const EDGE_M = 0.014;
/** Greyer or darker than this has no colour to speak of. */
const [LEAST_COLOUR, LEAST_LIGHT] = [0.55, 0.3];
const [FAINT_COLOUR, FAINT_LIGHT] = [0.12, 0.15];

/** Everything in metres. The picture is made `lighter` afterwards. */
export async function coated(
  { position, uvs, index, picture }: Part,
  { colour, across, along, height, hues, faint, plate }: Coat,
  lighter = 1,
): Promise<Uint8Array> {
  const { data, info } = await sharp(picture)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const shown = (i: number): vec3 => [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0];
  /** How far inside of the place that is painted. */
  const inside = ([x, y, z]: vec3): number =>
    Math.min(across - Math.abs(x), z - along[0], along[1] - z, y - height[0], height[1] - y);
  const painted = new Map<number, number>();
  for (let t = 0; t < index.length; t += 3) {
    const own = [0, 1, 2].map((k) => index[t + k] ?? 0);
    const [a, b, c] = own.map((i) => [...position.subarray(i * 3, i * 3 + 3)]) as [
      vec3,
      vec3,
      vec3,
    ];
    const face = new Triangle(new Vector3(...a), new Vector3(...b), new Vector3(...c));
    if (plate && face.getNormal(new Vector3()).z < 0.35) continue;
    const spots = own.map(
      (i) => [(uvs[i * 2] ?? 0) * info.width, (uvs[i * 2 + 1] ?? 0) * info.height] as const,
    );
    eachPixel(spots, [info.width, info.height], MARGIN, (x, y, near) => {
      const { weights, off } = near(x + 0.5, y + 0.5);
      if (off > MARGIN) return;
      const point = [0, 1, 2].map(
        (k) => (a[k] ?? 0) * weights[0] + (b[k] ?? 0) * weights[1] + (c[k] ?? 0) * weights[2],
      ) as vec3;
      const [i, deep] = [(y * info.width + x) * 3, inside(point)];
      if (deep < 0 || (hues && !among(shown(i), hues, faint))) return;
      painted.set(i, deep);
    });
  }
  const light = (i: number) => shown(i).reduce((sum, c) => sum + c, 0);
  const usual = [...painted.keys()].reduce((sum, i) => sum + light(i), 0) / painted.size;
  const coat = [1, 3, 5].map(
    (at) => 255 * (Number.parseInt(colour.slice(at, at + 2), 16) / 255) ** lighter,
  );
  for (const [i, deep] of painted) {
    const shade = Math.min(1.3, 0.6 + (0.4 * light(i)) / usual);
    const edge = plate && deep < EDGE_M ? 0.4 : 1;
    data.set(
      coat.map((c) => Math.min(255, Math.round(c * shade * edge))),
      i,
    );
  }
  return new Uint8Array(await sharp(data, { raw: info }).png().toBuffer());
}

function among([r, g, b]: vec3, [from, to]: readonly [number, number], faint = false): boolean {
  const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
  const [colour, light] = faint ? [FAINT_COLOUR, FAINT_LIGHT] : [LEAST_COLOUR, LEAST_LIGHT];
  if (most < 255 * light || (most - least) / most < colour) return false;
  const [after, first, second] = most === r ? [0, g, b] : most === g ? [120, b, r] : [240, r, g];
  const hue = after + (60 * (first - second)) / (most - least);
  return hue >= from && hue <= to;
}
