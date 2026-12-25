/** Reads the layout written by `crates/sim/src/snapshot.rs`. Keep them in step. */

export const SNAPSHOT_VERSION = 3;
export const HEADER_WORDS = 4;
export const COLUMNS = 6;

const METRES = 1 / 65536;

/** What one entry of the `packed` column holds. */
export const kindIn = (packed: number): number => packed & 0xffff;
export const ownerIn = (packed: number): number => (packed >>> 16) & 0xff;
export const isDigging = (packed: number): boolean => (packed & (1 << 24)) !== 0;

export interface Snapshot {
  readonly buffer: ArrayBuffer;
  readonly tick: number;
  readonly count: number;
  /** Differs from the last one whenever a trench plan changed in any way. */
  readonly trenchChanges: number;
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
  const header = new Int32Array(buffer, 0, HEADER_WORDS);
  const [version, tick = 0, count = 0, trenchChanges = 0] = header;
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
    trenchChanges,
    ids,
    unitIds,
    packed,
    xOf: (i) => (x[i] ?? 0) * METRES,
    zOf: (i) => (z[i] ?? 0) * METRES,
    kindOf: (i) => kindIn(packed[i] ?? 0),
    ownerOf: (i) => ownerIn(packed[i] ?? 0),
    facingXOf: (i) => (((facing[i] ?? 0) << 16) >> 16) / 16384,
    facingZOf: (i) => ((facing[i] ?? 0) >> 16) / 16384,
  };
}
