import { describe, expect, test } from "vitest";
import { chunksNear, Surface, TerrainField } from "./field.ts";
import { explode, simulate } from "./testing.ts";

const TRENCH = {
  size_m: 96,
  trenches: [
    [
      [1000, 4800],
      [8600, 4800],
    ],
  ],
};

describe("TerrainField", () => {
  test("a structure is solid ground, except for the copy that is drawn", async () => {
    const at_cm = [4800, 4800];
    const structures = [{ player: 0, kind: "hut", at_cm, towards_cm: [4800, 0] }];
    const { patch, field } = await simulate({ size_m: 96 }, { structures });
    expect(field.surface[field.index(48, 48)]).toBe(Surface.Structure);
    expect(field.heightAt(48, 48)).toBeCloseTo(2.1);
    expect(field.heightAt(48, 49.9)).toBeCloseTo(2.1);
    expect(field.heightAt(48, 50.1)).toBeCloseTo(0);
    const drawn = new TerrainField({ bare: true });
    drawn.apply(patch);
    expect(drawn.heightAt(48, 48)).toBe(0);
    expect(drawn.size).toBe(96);
  });

  test("a wreck stands on ground that is drawn without it", async () => {
    const { patch } = await simulate({ size_m: 64 });
    const words = new Int32Array(patch.slice(0));
    // The first cell of the first chunk, 1.3 m up.
    const [heights, surfaces] = [5, 5 + 32 * 32];
    words[heights] = ((words[heights] ?? 0) & ~0xffff) | 130;
    words[surfaces] = ((words[surfaces] ?? 0) & ~0xff) | Surface.Wreck;
    const [field, drawn] = [new TerrainField(), new TerrainField({ bare: true })];
    field.apply(words.slice().buffer);
    drawn.apply(words.slice().buffer);
    expect(field.isWreck(0.5, 0.5)).toBe(true);
    expect(field.heightAt(0.5, 0.5)).toBeCloseTo(1.3);
    expect(field.belowWreck(0.5, 0.5)).toBeCloseTo(0);
    expect(drawn.heightAt(0.5, 0.5)).toBeCloseTo(0);
    expect(field.isWreck(1.5, 0.5)).toBe(false);
  });

  test("reads the terrain the simulation sends", async () => {
    const { field } = await simulate(TRENCH);
    expect(field.size).toBe(96);
    const floor = field.index(50, 48);
    expect(field.height[floor]).toBe(-160);
    expect(field.original[floor]).toBe(0);
    expect(field.surface[floor]).toBe(Surface.Trench);
    expect(field.surface[field.index(50, 50)]).toBe(Surface.Spoil);
    expect(field.surface[field.index(50, 60)]).toBe(Surface.Soil);
  });

  test("a patch reports just the cells that changed", async () => {
    const { sim, field } = await simulate({ size_m: 96 });
    explode(sim, 40, 45, 2, 1);
    const [area, ...others] = field.apply(sim.terrain() ?? new ArrayBuffer(0));
    expect(others).toEqual([]);
    expect(area?.x0).toBeGreaterThanOrEqual(36);
    expect(area?.x1).toBeLessThanOrEqual(44);
    expect(area?.z0).toBeGreaterThanOrEqual(41);
    expect(area?.z1).toBeLessThanOrEqual(49);
    expect(field.height[field.index(40, 45)]).toBeLessThan(-80);
  });

  test("vehicles stand on the banks of a trench and not on its floor", async () => {
    const { field } = await simulate({
      size_m: 96,
      trenches: [
        [
          [1000, 4850],
          [8600, 4850],
        ],
      ],
    });
    for (const z of [47.05, 47.5, 48.5, 49.9, 49.98]) {
      expect(field.bridged(50.3, z), `${z}`).toBeCloseTo(0.7, 2);
    }
    expect(field.bridged(50.3, 60)).toBeCloseTo(0);
    // One that is half dug is no different.
    for (let cell = 0; cell < field.surface.length; cell++) {
      if (field.surface[cell] !== Surface.Trench) continue;
      [field.surface[cell], field.height[cell]] = [Surface.Spoil, -90];
    }
    expect(field.bridged(50.3, 48.5)).toBeCloseTo(0.7, 2);
  });

  test("vehicles do not stand on roofs, walls and wrecks", async () => {
    const structures = [{ player: 0, kind: "hut", at_cm: [4800, 4800], towards_cm: [4800, 0] }];
    const { field } = await simulate({ size_m: 96 }, { structures });
    expect(field.bridged(48, 48)).toBeCloseTo(0);
    const wreck = field.index(20, 20);
    [field.surface[wreck], field.height[wreck]] = [Surface.Wreck, 130];
    expect(field.bridged(20.5, 20.5)).toBeCloseTo(0);
    const wall = field.index(30, 30);
    [field.surface[wall], field.height[wall]] = [Surface.Masonry, 250];
    expect(field.bridged(30.5, 30.5)).toBeCloseTo(0);
    // They do drive over what is low enough.
    field.height[wall] = 80;
    expect(field.bridged(30.5, 30.5)).toBeCloseTo(0.8);
  });

  test("ground height is level across a trench floor right up to its wall", async () => {
    const { field } = await simulate(TRENCH);
    for (const z of [47.02, 47.5, 48, 48.5, 48.98]) {
      expect(field.heightAt(50.3, z)).toBeCloseTo(-1.6, 5);
    }
    expect(field.heightAt(50.3, 49.05)).toBeGreaterThan(0.6);
  });

  test("above a trench is level with the earth beside it, and nowhere else is", async () => {
    const { field } = await simulate(TRENCH);
    expect(field.heightAt(50.5, 48.5)).toBeLessThan(-1);
    // Both rows of it, seen from either side.
    expect(field.aboveTrench(50.5, 47.5)).toBeCloseTo(0.7);
    expect(field.aboveTrench(50.5, 48.5)).toBeCloseTo(0.7);
    expect(field.aboveTrench(50.5, 60)).toBeUndefined();
    expect(field.aboveTrench(-3, 48)).toBeUndefined();
  });

  test("ground height has no jumps where there is no wall", async () => {
    const { sim, field } = await simulate({ base: "broken_ridge" });
    explode(sim, 128, 170, 4, 1.4);
    field.apply(sim.terrain() ?? new ArrayBuffer(0));
    let previous = field.heightAt(120, 170.3);
    for (let x = 120; x < 136; x += 0.05) {
      const height = field.heightAt(x, 170.3);
      expect(Math.abs(height - previous)).toBeLessThan(0.08);
      previous = height;
    }
  });

  test("ground height at a corner is that of the cells around it that share a surface", async () => {
    const at_cm = [6000, 6000];
    const structures = [{ player: 0, kind: "hut", at_cm, towards_cm: [4800, 0] }];
    const { sim, field } = await simulate(TRENCH, { structures });
    explode(sim, 30, 47, 4, 1.4);
    explode(sim, 1, 95, 3, 1);
    field.apply(sim.terrain() ?? new ArrayBuffer(0));
    const { size } = field;
    const groups = new Int8Array(4);
    let steps = 0;
    for (let cell = 0; cell < size * size; cell++) {
      const [cx, cz] = [cell % size, Math.floor(cell / size)];
      // The cell is the south-eastern one of its first corner.
      field.groupsAt(cx, cz, groups);
      const around = [cell - size - 1, cell - size, cell - 1, cell];
      const same = around.filter((_, k) => groups[k] === groups[3]);
      const mean = same.reduce((sum, i) => sum + (field.height[i] ?? 0), 0) / same.length / 100;
      if (field.heightAt(cx, cz) !== mean) throw new Error(`${cx} ${cz}: not ${mean}`);
      if (same.length < 4) steps++;
    }
    expect(steps, "there are some to be seen").toBeGreaterThan(300);
  });

  test("ground height outside the map is that of the nearest edge", async () => {
    const { field } = await simulate({ base: "broken_ridge" });
    expect(field.heightAt(-50, 300)).toBeCloseTo(field.heightAt(0, 256), 5);
  });
});

test("chunksNear finds every chunk within reach of a change", () => {
  const cell = (x: number, z: number) => ({ x0: x, z0: z, x1: x + 1, z1: z + 1 });
  expect(chunksNear([cell(16, 16)], 6, 96)).toEqual([0]);
  expect(chunksNear([cell(30, 16)], 6, 96)).toEqual([0, 1]);
  expect(chunksNear([cell(33, 33)], 6, 96)).toEqual([0, 1, 3, 4]);
  expect(chunksNear([cell(16, 16), cell(17, 16)], 6, 96)).toEqual([0]);
  expect(chunksNear([cell(95, 95)], 6, 96)).toEqual([8]);
});
