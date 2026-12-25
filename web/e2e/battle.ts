import type { Page } from "@playwright/test";

/** Headless Chrome says this about its own frame capture, not about the page. */
const CAPTURE_NOISE = /GPU stall due to ReadPixels/;

/** Opens a scenario. The returned list fills with anything the page complains about. */
export async function open(page: Page, scenario: string): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (m) => {
    const relevant = m.type() === "error" || m.type() === "warning";
    if (relevant && !CAPTURE_NOISE.test(m.text())) problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(`/?scenario=${scenario}`);
  await page.waitForFunction(() => window.rts !== undefined);
  return problems;
}

/** Opens a scenario, paused after so many ticks and with everything drawn. */
export async function openAt(page: Page, scenario: string, ticks: number): Promise<string[]> {
  const problems = await open(page, scenario);
  await page.evaluate(
    async ([scenario, ticks]) => {
      await window.rts?.pause();
      await window.rts?.load(scenario);
      if (ticks > 0) await window.rts?.step(ticks);
      await window.rts?.rendered();
    },
    [scenario, ticks] as const,
  );
  return problems;
}
