import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

const GAP = { x: 128, z: 96, distance: 50, heading: 30 };
const FLANK = { x: 60, z: 180, distance: 100, heading: -90 };

/** Until the page shows what the key did. */
const press = async (page: Page, key: string) => {
  await page.keyboard.press(key);
  await page.evaluate(() => window.rts?.rendered());
};
const camera = (page: Page) =>
  page.evaluate(() => {
    const { x = 0, z = 0, distance = 0, heading = 0 } = window.rts?.camera({}) ?? {};
    return { x, z, distance, heading };
  });
const look = (page: Page, pose: typeof GAP) =>
  page.evaluate(async (pose) => {
    window.rts?.camera(pose);
    await window.rts?.rendered();
  }, pose);
/** Whether the camera is on its way to a pose, or there. */
async function expectAt(page: Page, pose: typeof GAP): Promise<void> {
  const at = await camera(page);
  for (const key of ["x", "z", "distance"] as const) expect(at[key]).toBeCloseTo(pose[key], 1);
  // Any number of whole turns more is the same direction.
  expect(Math.cos(((at.heading - pose.heading) * Math.PI) / 180)).toBeCloseTo(1, 3);
}

test("views are saved with their direction and zoom, and one key goes back", async ({
  page,
}, info) => {
  const problems = await openAt(page, "sandbox", 1);
  await look(page, GAP);
  await press(page, "Shift+KeyU");
  await look(page, FLANK);
  await press(page, "Shift+KeyI");
  await page.waitForTimeout(200);
  await page.screenshot({ path: info.outputPath("saved.png") });
  await press(page, "KeyU");
  await expectAt(page, GAP);
  await press(page, "KeyI");
  await expectAt(page, FLANK);

  // Saved again, it is another one.
  await look(page, { ...GAP, x: 150 });
  await press(page, "Shift+KeyI");
  await look(page, FLANK);
  await press(page, "KeyI");
  await expectAt(page, { ...GAP, x: 150 });
  expect(problems).toEqual([]);
});

test("a turn on the way back is never more than half of one", async ({ page }) => {
  await openAt(page, "sandbox", 1);
  await look(page, { ...GAP, heading: 170 });
  await press(page, "Shift+KeyO");
  await look(page, { ...GAP, heading: 350 + 360 });
  await press(page, "KeyO");
  const { heading } = await camera(page);
  expect(Math.abs(heading - 710)).toBeLessThanOrEqual(180);
  await expectAt(page, { ...GAP, heading: 170 });
});

test("a key without a saved view goes nowhere, and says how to save one", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await look(page, GAP);
  await press(page, "KeyO");
  await expectAt(page, GAP);
  await expect(page.locator("#sight")).toContainText("Shift and O saves this view");
  // There is no post in the sandbox.
  await press(page, "KeyP");
  await expectAt(page, GAP);
  // With these keys browsers do something of their own.
  await press(page, "Control+Shift+KeyU");
  await press(page, "Alt+Shift+KeyO");
  await look(page, FLANK);
  await press(page, "KeyU");
  await press(page, "KeyO");
  await expectAt(page, FLANK);
  expect(problems).toEqual([]);
});

test("P goes to the post without anything saved, and a new battle forgets the views", async ({
  page,
}) => {
  const problems = await openAt(page, "hold-the-gap", 1);
  await look(page, FLANK);
  await press(page, "Shift+KeyU");
  await press(page, "KeyP");
  await expectAt(page, { ...FLANK, x: 128, z: 134 });

  await page.evaluate(() => window.rts?.load("hold-the-gap"));
  const before = await camera(page);
  await press(page, "KeyU");
  await expectAt(page, before);
  expect(problems).toEqual([]);
});

test("saved views have their letters on the minimap", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  /** Pale pixels around a place where there is nothing else. */
  const pale = async () => {
    await page.waitForTimeout(200);
    return page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>("#minimap canvas");
      if (!canvas) throw new Error("there is no minimap");
      const copy = new OffscreenCanvas(canvas.width, canvas.width).getContext("2d");
      copy?.drawImage(canvas, 0, 0);
      const metre = canvas.width / 256;
      const data = copy?.getImageData(30 * metre - 9, 220 * metre - 9, 18, 18).data ?? [];
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if ((data[i] ?? 0) > 200 && (data[i + 2] ?? 0) > 180 && (data[i + 3] ?? 0) > 200) count++;
      }
      return count;
    });
  };
  await look(page, { x: 30, z: 220, distance: 60, heading: 0 });
  const before = await pale();
  await press(page, "Shift+KeyI");
  expect(await pale()).toBeGreaterThan(before + 12);
  expect(problems).toEqual([]);
});
