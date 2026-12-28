/** What the ring round a point looks like. Knows nothing about drawing. */

import type { PointView, Whose } from "../match/stand.ts";

export interface Stretch {
  /** Ours is unbroken, theirs has teeth, and nobody's is only dashes. */
  whose: Whose | undefined;
  /** Clockwise from the north, from 0 to 1. */
  from: number;
  to: number;
  colour: "pale" | "amber" | "red";
  /** From 0 to 1. */
  light: number;
}

/** Where two fight over it, each has three parts of the ring. */
const PARTS = 6;
const GAP = 0.008;
const [LIGHT, WEAK, DARK] = [0.85, 0.47, 0.3];

const ownColour = (whose: Whose | undefined) => (whose === "theirs" ? "red" : "pale");

/** `bright` changes back and forth, for what blinks. */
export function ringOf(
  { owner, taker, share, foughtOver }: Pick<PointView, "owner" | "taker" | "share" | "foughtOver">,
  bright: boolean,
): Stretch[] {
  if (foughtOver) {
    return Array.from({ length: PARTS }, (_, i) => {
      const whose = i % 2 === 0 ? "ours" : "theirs";
      const [from, to] = [i / PARTS + GAP, (i + 1) / PARTS - GAP];
      const light = (whose === "ours") === bright ? LIGHT : DARK;
      return { whose, from, to, colour: ownColour(whose), light };
    });
  }
  if (!taker) return [{ whose: owner, from: 0, to: 1, colour: ownColour(owner), light: LIGHT }];
  const colour = taker === "ours" ? "amber" : "red";
  return [
    { whose: taker, from: 0, to: share, colour, light: LIGHT },
    { whose: owner, from: share, to: 1, colour: ownColour(owner), light: WEAK },
  ];
}
