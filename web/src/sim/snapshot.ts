/** Reads the layout written by `crates/sim/src/snapshot.rs`. Keep them in step. */

export const SNAPSHOT_VERSION = 2;
export const HEADER_WORDS = 4;
export const COLUMNS = 6;

const METRES = 1 / 65536;

export interface Snapshot {
  readonly buffer: ArrayBuffer;
  readonly tick: number;
  readonly count: number;
  /** Ascending. */
  readonly ids: Int32Array;
  readonly unitIds: Int32Array;
  readonly packed: Int32Array;
  xOf(index: number): number;
  zOf(index: number): number;
  kindOf(index: number): number;
  ownerOf(index: number): number;
  /** Which way it faces, as a vector of length 1. */
  facingXOf(index: number): number;
  facingZOf(index: number): number;
}

export function decodeSnapshot(buffer: ArrayBuffer): Snapshot {
  const [version, tick = 0, count = 0] = new Int32Array(buffer, 0, HEADER_WORDS);
  if (version !== SNAPSHOT_VERSION) {
    throw new Error(`snapshot version ${version}, expected ${SNAPSHOT_VERSION}: rebuild the WASM`);
  }
  const column = (index: number) =>
    new Int32Array(buffer, (HEADER_WORDS + index * count) * 4, count);
  const [ids, x, z] = [column(0), column(1), column(2)];
  const [unitIds, packed, facing] = [column(3), column(4), column(5)];
  return {
    buffer,
    tick,
    count,
    ids,
    unitIds,
    packed,
    xOf: (i) => (x[i] ?? 0) * METRES,
    zOf: (i) => (z[i] ?? 0) * METRES,
    kindOf: (i) => (packed[i] ?? 0) & 0xffff,
    ownerOf: (i) => (packed[i] ?? 0) >>> 16,
    facingXOf: (i) => (((facing[i] ?? 0) << 16) >> 16) / 16384,
    facingZOf: (i) => ((facing[i] ?? 0) >> 16) / 16384,
  };
}
