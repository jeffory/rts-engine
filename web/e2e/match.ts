/** What the tests about matches share. */

import type { Page } from "@playwright/test";
import { cameraStill } from "./battle.ts";

export const purse = (page: Page) => page.getByRole("region", { name: "Supplies" });
export const supplies = async (page: Page) =>
  Number((await purse(page).locator(".supplies").textContent())?.replace(",", ""));
export const quarters = (page: Page) => page.getByRole("region", { name: "Chosen building" });

interface More {
  player: number;
  kind: string;
  at: readonly [x: number, z: number];
}

/** The match begins with these as well. Places are in metres. */
export async function withMore(
  page: Page,
  scenario: string,
  units: readonly More[],
  structures: readonly More[] = [],
  { led = true } = {},
): Promise<void> {
  const placed = (all: readonly More[]) =>
    all.map(({ player, kind, at: [x, z] }) => ({ player, kind, at_cm: [x * 100, z * 100] }));
  const built = placed(structures).map((one) => ({ ...one, towards_cm: [12_800, 12_800] }));
  const more = `"structures": ${JSON.stringify(built)}, "units": ${JSON.stringify(placed(units))}`;
  await page.route(`**/scenarios/${scenario}.json*`, async (route) => {
    const response = await route.fetch();
    // It comes as a line of code that holds the text.
    const body = (await response.text()).replace(
      '\\"units\\": []',
      JSON.stringify(more).slice(1, -1),
    );
    // Without a leader the other side does only what the test says.
    const alone = body.replace(', \\"computer\\": true', "");
    await route.fulfill({ response, body: led ? body : alone });
  });
}

export const step = (page: Page, seconds: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, seconds * 20);

/** The player's units of a kind. */
export const units = (page: Page, kind: string) =>
  page.evaluate((kind) => {
    const all = window.rts?.state().entities.filter((e) => e.kind === kind && e.owner === 0);
    return [...new Set((all ?? []).map((e) => e.unit ?? -1))].sort((a, b) => a - b);
  }, kind);

/** Where a place on the field is on the page, once the camera is at rest. */
export async function placeOf(page: Page, x: number, z: number): Promise<{ x: number; y: number }> {
  await cameraStill(page);
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  if (!at) throw new Error(`${x}, ${z} is not in view`);
  return at;
}

export async function click(page: Page, x: number, z: number, button: "left" | "right" = "left") {
  const at = await placeOf(page, x, z);
  await page.mouse.click(at.x, at.y, { button });
}
