/** Where a card goes, so that it covers nothing that the player needs. */

/** Part of the page, in pixels. */
export type Block = Pick<DOMRect, "left" | "top" | "right" | "bottom">;
type Room = [left: number, right: number];

/** How far there is room to both sides of a point, for something between two heights. */
export function roomAt(
  x: number,
  top: number,
  bottom: number,
  taken: readonly Block[],
  within: Pick<Block, "left" | "right">,
): Room {
  let { left, right } = within;
  for (const block of taken) {
    if (block.bottom <= top || block.top >= bottom) continue;
    // Of one above or below the point, the wider side stays free.
    const roomier = within.right - block.right > block.left - within.left;
    if (block.right <= x || (block.left < x && roomier)) left = Math.max(left, block.right);
    else right = Math.min(right, block.left);
  }
  return [left, right];
}

/** Where the scale stands, on which side of it the words are, and how wide they may be. */
export interface Beside {
  x: number;
  flip: boolean;
  words: number;
}

/**
 * A scale should stand at `x`, with words on one side of it and labels on the
 * other. The words get narrower, down to `least`, before they change sides, and
 * do both before the scale moves.
 */
export function beside(
  x: number,
  { words, least, labels, gap }: { words: number; least: number; labels: number; gap: number },
  [left, right]: Room,
): Beside {
  const [onLeft, onRight] = [x - gap - left, right - x - gap];
  const flip = onRight < Math.min(words, least) && onLeft > onRight;
  const at = flip ? Math.min(x, right - labels) : Math.max(x, left + labels);
  const room = flip ? at - gap - left : right - at - gap;
  return { x: at, flip, words: Math.min(words, room) };
}
