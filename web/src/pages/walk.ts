/** Arrow keys go to the nearest button in that direction. */

const STEPS: Readonly<Record<string, [right: number, down: number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Returns whether the key was one of them. */
export function walk(page: HTMLElement, event: KeyboardEvent): boolean {
  const step = STEPS[event.code];
  if (!step) return false;
  const at = document.activeElement;
  // Left and right move a slider.
  if (at instanceof HTMLInputElement && step[0] !== 0) return false;
  event.preventDefault();
  const all = [
    ...page.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)"),
  ].filter((one) => one.checkVisibility());
  if (!(at instanceof HTMLElement) || !all.includes(at)) {
    all[0]?.focus();
    return true;
  }
  const from = middleOf(at);
  let best: { one: HTMLElement; far: number } | undefined;
  for (const one of all) {
    const to = middleOf(one);
    const [x, y] = [to.x - from.x, to.y - from.y];
    const along = x * step[0] + y * step[1];
    const aside = Math.abs(x * step[1]) + Math.abs(y * step[0]);
    // In the direction of the arrow, and not much further to its side.
    if (one === at || along < 4 || aside > 6 * along) continue;
    const far = along + 2.5 * aside;
    if (!best || far < best.far) best = { one, far };
  }
  best?.one.focus();
  return true;
}

function middleOf(one: HTMLElement): { x: number; y: number } {
  const { left, top, width, height } = one.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
}
