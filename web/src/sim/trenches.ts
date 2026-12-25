/** Reads what `write_trench` in `crates/sim/src/query.rs` writes. */

export interface Section {
  /** Its middle, in metres. */
  x: number;
  z: number;
  /** Which way the trench runs, in radians clockwise from north. */
  heading: number;
  /** `blocked` cannot be dug. */
  state: "blocked" | "open" | "done";
  /** Metres it still has to go down. */
  left: number;
}

export interface Trench {
  /** -1 for a preview. */
  id: number;
  owner: number;
  sections: Section[];
}

export function decodeTrenches(buffer: ArrayBuffer): Trench[] {
  const words = new Int32Array(buffer);
  const trenches: Trench[] = [];
  let at = 0;
  while (at < words.length) {
    const [id = 0, owner = 0, count = 0] = words.subarray(at, at + 3);
    at += 3;
    const sections = Array.from({ length: count }, (_, i): Section => {
      const [x = 0, z = 0, along = 0, left = 0] = words.subarray(at + 4 * i, at + 4 * i + 4);
      return {
        x: x / 100,
        z: z / 100,
        heading: Math.atan2((along << 16) >> 16, -(along >> 16)),
        state: left < 0 ? "blocked" : left === 0 ? "done" : "open",
        left: Math.max(0, left) / 100,
      };
    });
    at += 4 * count;
    trenches.push({ id, owner, sections });
  }
  return trenches;
}
