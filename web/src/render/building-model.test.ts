import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";
import type { StructureKind } from "../sim/module.ts";
import { isBrood } from "./brood-model.ts";
import { buildingModel, hasBlocks } from "./building-model.ts";
import { isGuild } from "./guild-model.ts";
import { drawnAt } from "./structure-model.ts";

const file = new URL("../../../data/structures.json", import.meta.url);
const data: Record<string, Omit<StructureKind, "name">> = JSON.parse(await readFile(file, "utf8"));
const kinds = Object.entries(data).map(([name, kind]) => ({ ...kind, name }) as StructureKind);
/** What people go into is made from its data. The swarm and the guild have models of their own. */
const plain = kinds.filter(
  ({ name, ports = [] }) => ports.length === 0 && !isBrood(name) && !isGuild(name),
);

/** What may stand out over the ground that it blocks, in metres: eaves, ramps and barrels. */
const EAVES = 0.6;
const BARRELS: Readonly<Record<string, number>> = {
  sentry_gun: 2.1,
  gun_pit: 2.2,
  rivet_tower: 0.8,
  tank_works: 2.4,
};

describe("a building without a model of its own", () => {
  test("has a look", () => {
    expect(plain.length).toBeGreaterThan(10);
    expect(plain.filter(({ name }) => !hasBlocks(name))).toEqual([]);
    expect(hasBlocks("bunker")).toBe(false);
  });

  test.each(plain.map((kind) => [kind.name, kind] as const))(
    "%s stands on the ground that it blocks",
    (name, kind) => {
      const { solid, earth } = buildingModel(kind, 0x3f7f93);
      solid.geometry.computeBoundingBox();
      const box = solid.geometry.boundingBox;
      const [w, d] = [kind.width_cm / 200, kind.depth_cm / 200];
      const far = BARRELS[name] ?? EAVES;
      expect(box?.min.x).toBeGreaterThan(-w - EAVES);
      expect(box?.max.x).toBeLessThan(w + EAVES);
      expect(box?.min.z).toBeGreaterThan(-d - far);
      expect(box?.max.z).toBeLessThan(d + EAVES);
      // Nor is there free ground that nobody can walk on.
      expect(box?.min.x).toBeLessThan(-w + 1);
      expect(box?.max.x).toBeGreaterThan(w - 1);
      expect(box?.min.z).toBeLessThan(-d + 1);
      expect(box?.max.z).toBeGreaterThan(d - 1);
      for (const { geometry } of [solid, earth]) {
        const { array } = geometry.getAttribute("position");
        expect(array.every(Number.isFinite)).toBe(true);
      }
    },
  );

  test("comes up step by step, and is all there in the end", () => {
    for (const kind of plain) {
      const { solid } = buildingModel(kind, 0);
      const drawn = [0, 0.25, 0.5, 0.75, 1].map((done) => drawnAt(solid, done));
      expect(drawn, kind.name).toEqual(drawn.toSorted((a, b) => a - b));
      expect(drawn[0], kind.name).toBe(0);
      expect(new Set(drawn).size, kind.name).toBeGreaterThan(2);
      expect(drawn.at(-1), kind.name).toBe(solid.geometry.getIndex()?.count);
    }
  });

  test("is a plain block of the right size if nobody has given it a look", () => {
    const kind = { ...(plain[0] as StructureKind), name: "zeppelin_mast", height_cm: 500 };
    const { solid } = buildingModel(kind, 0);
    solid.geometry.computeBoundingBox();
    expect(solid.geometry.boundingBox?.max.y).toBeCloseTo(5.1, 0);
  });
});
