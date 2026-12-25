/** Reads the answers about places, cover and targets from `crates/sim/src/query.rs`. */

export interface Worth {
  /** In metres. */
  x: number;
  z: number;
  /** Protection in percent, or the owner for `claims`. See the query. */
  value: number;
}

export function decodeWorth(buffer: ArrayBuffer): Worth[] {
  const words = new Int32Array(buffer);
  return Array.from({ length: words.length / 3 }, (_, i) => ({
    x: (words[3 * i] ?? 0) / 100,
    z: (words[3 * i + 1] ?? 0) / 100,
    value: words[3 * i + 2] ?? 0,
  }));
}

export interface LineOfFire {
  from: [number, number];
  to: [number, number];
  owner: number;
  /** How much of the fire the ground keeps off the target, in percent. */
  protection: number;
}

export function decodeLinesOfFire(buffer: ArrayBuffer): LineOfFire[] {
  const words = new Int32Array(buffer);
  return Array.from({ length: words.length / 6 }, (_, i) => {
    const [a = 0, b = 0, c = 0, d = 0, owner = 0, protection = 0] = words.subarray(
      6 * i,
      6 * i + 6,
    );
    return { from: [a / 100, b / 100], to: [c / 100, d / 100], owner, protection };
  });
}
