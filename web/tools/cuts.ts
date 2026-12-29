/** Cuts pieces of a model along planes, and puts them there several times. */

import type { Part } from "./model-parts.ts";

/** A direction, and how far out something may be that way, in metres from the middle. */
export type Plane = readonly [x: number, y: number, z: number, most: number];

/** Turned to the right by so many degrees about the middle, after it was mirrored. */
export interface Copy {
  part: string;
  heading: number;
  mirrored?: true;
}

interface Corner {
  at: readonly number[];
  uv: readonly number[];
}

/** Leaves out all that is further out than the planes say. New corners lie exactly on them. */
export function cut(part: Part, planes: readonly Plane[]): Part {
  const { position, uvs, index, picture } = part;
  let faces: Corner[][] = [];
  for (let t = 0; t < index.length; t += 3) {
    faces.push(
      [...index.subarray(t, t + 3)].map((i) => ({
        at: [...position.subarray(i * 3, i * 3 + 3)],
        uv: [...uvs.subarray(i * 2, i * 2 + 2)],
      })),
    );
  }
  for (const plane of planes) {
    faces = faces.map((face) => inside(face, plane)).filter(({ length }) => length > 2);
  }
  // What is left of a triangle has more corners than that.
  const corners = faces.flatMap((face) =>
    face.slice(2).flatMap((c, k) => [face[0] as Corner, face[k + 1] as Corner, c]),
  );
  // Corners in the same place are one, or nobody could make it simpler afterwards.
  const known = new Map<string, number>();
  const each: Corner[] = [];
  const order = corners.map((corner) => {
    const key = [...corner.at, ...corner.uv].map((v) => v.toFixed(5)).join();
    const i = known.get(key) ?? each.push(corner) - 1;
    known.set(key, i);
    return i;
  });
  return {
    position: Float32Array.from(each.flatMap(({ at }) => at)),
    uvs: Float32Array.from(each.flatMap(({ uv }) => uv)),
    index: Uint32Array.from(order),
    picture,
  };
}

function inside(face: readonly Corner[], [x, y, z, most]: Plane): Corner[] {
  const over = ({ at: [a = 0, b = 0, c = 0] }: Corner) => a * x + b * y + c * z - most;
  return face.flatMap((a, k) => {
    const b = face[(k + 1) % face.length] as Corner;
    const [here, there] = [over(a), over(b)];
    const kept = here <= 0 ? [a] : [];
    if (here * there >= 0) return kept;
    const t = here / (here - there);
    const mix = (from: readonly number[], to: readonly number[]) =>
      from.map((v, i) => v + ((to[i] ?? 0) - v) * t);
    return [...kept, { at: mix(a.at, b.at), uv: mix(a.uv, b.uv) }];
  });
}

export function copied(part: Part, { heading, mirrored }: Copy): Part {
  const angle = (heading * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  const position = Float32Array.from(part.position);
  for (let i = 0; i < position.length; i += 3) {
    const [x, z] = [(position[i] ?? 0) * (mirrored ? -1 : 1), position[i + 2] ?? 0];
    position[i] = x * cos - z * sin;
    position[i + 2] = x * sin + z * cos;
  }
  // A mirror turns every triangle inside out.
  const index = mirrored ? part.index.toReversed() : part.index;
  return { ...part, position, index };
}
