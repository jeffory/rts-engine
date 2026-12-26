import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import { FACES } from "../render/unit-view.ts";
import { MARKS, PORTRAITS } from "./pictures.ts";

test("every kind of unit has a portrait and a mark", async () => {
  const file = new URL("../../../data/units.json", import.meta.url);
  const units: Record<string, { companion?: { kind: string } }> = JSON.parse(
    await readFile(file, "utf8"),
  );
  // What goes along with others is shown with them, and never by itself.
  const along = new Set(Object.values(units).map(({ companion }) => companion?.kind));
  const kinds = Object.keys(units);
  expect(kinds.length).toBeGreaterThan(5);
  for (const kind of kinds) {
    const face = FACES[kind];
    const portrait = PORTRAITS[`./portraits/${face?.portrait}.webp`];
    if (!along.has(kind)) expect(portrait, kind).toBeDefined();
    expect(MARKS[`./marks/${face?.mark}.svg`], kind).toContain("<svg");
  }
});
