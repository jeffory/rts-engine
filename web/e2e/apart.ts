/** Whether the parts of the page leave each other room, at every size of the window. */

import { expect, type Page } from "@playwright/test";

export const select = (page: Page, units: readonly number[]) =>
  page.evaluate((units) => window.rts?.select([...units]), units);

/** Rests the mouse on the numbers of the groups, until everything about them shows. */
export async function showGroups(page: Page): Promise<void> {
  const ladder = page.getByRole("navigation", { name: "Groups" });
  const box = await ladder.locator(".rung:visible b").first().boundingBox();
  if (!box) throw new Error("there are no groups");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(ladder).toHaveClass(/\bopen\b/);
}

/** The last ones are 1366x768 with the page at 125% and 150%. */
export const SIZES = [
  [2560, 1440],
  [1920, 1080],
  [1366, 768],
  [1280, 720],
  [1093, 614],
  [911, 512],
] as const;

/** Whether everything has a place of its own, with all of some units selected and with one. */
export async function expectApart(page: Page, all: number[]): Promise<void> {
  const wrong = () =>
    page.evaluate(() => {
      const found: string[] = [];
      const parts = document.querySelectorAll<HTMLElement>(
        "#sight button, #minimap, #purse, #built, .post, .facts, .paused, .time .soon p, .time .until b, .sandbox label",
      );
      const shown = [...parts].filter((part) => part.checkVisibility());
      const boxes = shown.map((part) => ({ part, box: part.getBoundingClientRect() }));
      const called = (part: HTMLElement) => part.id || part.textContent || part.className;
      boxes.forEach(({ part, box }, i) => {
        if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) {
          found.push(`${called(part)} is outside`);
        }
        for (const other of boxes.slice(i + 1)) {
          const across = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
          const down = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
          if (part.contains(other.part) || other.part.contains(part)) continue;
          if (across > 1 && down > 1) found.push(`${called(part)} is over ${called(other.part)}`);
        }
        const size = Number.parseFloat(getComputedStyle(part).fontSize);
        if (size < 12) found.push(`${called(part)} is small`);
      });
      return found;
    });
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    for (const units of [all, all.slice(0, 1)]) {
      await select(page, units);
      await expect.poll(wrong, `${width}x${height}`).toEqual([]);
    }
    await showGroups(page);
    await expect.poll(wrong, `${width}x${height} with the groups in full`).toEqual([]);
    await page.mouse.move(width / 2, height / 2);
  }
}
