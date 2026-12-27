/** Rebuilds terrain meshes off the page's thread, so shelling cannot stall it. */

import { chunksNear, TerrainField } from "./field.ts";
import { buildChunk, type ChunkMesh, MESH_REACH } from "./mesher.ts";

export interface MeshBatch {
  size: number;
  /** How many patches this batch brings the picture up to date with. */
  patches: number;
  /** Shown together, so chunks never disagree at their borders. */
  chunks: ChunkMesh[];
}

const field = new TerrainField({ bare: true });
let waiting: ArrayBuffer[] = [];

self.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
  // Patches that arrive while a batch is being built are handled as one.
  if (waiting.push(data) === 1) setTimeout(rebuild);
};

function rebuild(): void {
  const patches = waiting;
  waiting = [];
  const areas = patches.flatMap((patch) => field.apply(patch));
  const chunks = chunksNear(areas, MESH_REACH, field.size).map((c) => buildChunk(field, c));
  const batch: MeshBatch = { size: field.size, patches: patches.length, chunks };
  self.postMessage(batch, { transfer: chunks.flatMap(buffersOf) });
}

function buffersOf({ ledge, grass, stones, ...rest }: ChunkMesh): ArrayBuffer[] {
  const { ground, timber, sacks, wire } = rest;
  const parts = [ground, timber, sacks, wire].flatMap((part) => Object.values(part));
  return [...parts, ledge, grass, stones].map((array) => array.buffer);
}
