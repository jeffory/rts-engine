import type { Page } from "@playwright/test";

/** Headless Chrome says this about its own frame capture, not about the page. */
const CAPTURE_NOISE = /GPU stall due to ReadPixels/;

/** Fills with anything the page complains about. Call it before the page is opened. */
export function noted(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (m) => {
    const relevant = m.type() === "error" || m.type() === "warning";
    if (relevant && !CAPTURE_NOISE.test(m.text())) problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  return problems;
}

/** Opens a scenario. The returned list fills with anything the page complains about. */
export async function open(page: Page, scenario: string): Promise<string[]> {
  const problems = noted(page);
  await page.goto(`/?scenario=${scenario}`);
  await page.waitForFunction(() => window.rts !== undefined);
  return problems;
}

/**
 * Opens a scenario, paused after so many ticks and with everything drawn. Without
 * `fog` everybody sees everything, for tests that look at enemies far away.
 */
export async function openAt(
  page: Page,
  scenario: string,
  ticks: number,
  { fog = true } = {},
): Promise<string[]> {
  const problems = await open(page, scenario);
  await page.evaluate(
    async ([scenario, ticks, fog]) => {
      await window.rts?.pause();
      await window.rts?.load(scenario, undefined, { fog });
      if (ticks > 0) await window.rts?.step(ticks);
      await window.rts?.rendered();
    },
    [scenario, ticks, fog] as const,
  );
  return problems;
}

/**
 * The camera glides to the height of the ground below it. Until it is there,
 * the same place on the page is somewhere else in the world each time. This
 * follows one place: what the middle of the page shows may be a wall, and that
 * is as far away as before while the camera sinks.
 */
export async function cameraStill(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const at = window.rts?.groundAt(innerWidth / 2, innerHeight / 2);
    if (!at) throw new Error("there is no ground in the middle of the page");
    const seen = () => window.rts?.onPage(at.x, at.z) ?? { x: 0, y: 0 };
    let before: { x: number; y: number };
    let now = seen();
    do {
      before = now;
      for (let i = 0; i < 6; i++) await new Promise((done) => requestAnimationFrame(done));
      now = seen();
    } while (Math.hypot(now.x - before.x, now.y - before.y) > 0.1);
  });
}
