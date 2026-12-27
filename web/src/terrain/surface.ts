/** What the ground is like, cell by cell. */

/** Numbered as in `crates/sim/src/terrain.rs`. */
export const Surface = {
  Soil: 0,
  Grass: 1,
  Rock: 2,
  Spoil: 3,
  Trench: 4,
  Masonry: 5,
  Scorched: 6,
  /** Below something that was built. Its height is that of the roof. */
  Structure: 7,
  /** Below a wreck, which counts as `WRECK_M` high. */
  Wreck: 8,
  /** Below a low wall with so many layers of sandbags. */
  LowWall1: 9,
  LowWall2: 10,
  LowWall3: 11,
  /** The same after something has hit it. Without any layer it is flat. */
  BrokenWall0: 12,
  BrokenWall1: 13,
  BrokenWall2: 14,
  /** Stakes with the first coils on them, which catch nobody yet. */
  Wire1: 15,
  Wire2: 16,
  /** Something heavy has driven over it. */
  FlatWire: 17,
} as const;
