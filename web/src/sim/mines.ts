/** Reads what `write_mines` in `crates/sim/src/query.rs` writes. */

export interface Mine {
  /** In metres. */
  x: number;
  z: number;
  /** Whether our own people laid it, who do not set it off. */
  own: boolean;
}

const WORDS = 3;

export function decodeMines(buffer: ArrayBuffer, player: number): Mine[] {
  const words = new Int32Array(buffer);
  return Array.from({ length: words.length / WORDS }, (_, i) => {
    const [x = 0, z = 0, owner] = words.subarray(WORDS * i, WORDS * (i + 1));
    return { x: x / 100, z: z / 100, own: owner === player };
  });
}
