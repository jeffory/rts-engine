import { describe, expect, test } from "vitest";
import { Volume } from "./volume.ts";

function storage(kept: Record<string, string> = {}) {
  return {
    kept,
    getItem: (key: string) => kept[key] ?? null,
    setItem: (key: string, value: string) => {
      kept[key] = value;
    },
  };
}

describe("Volume", () => {
  test("is heard at first, and not too loud", () => {
    const { volume, muted } = new Volume(storage());
    expect(muted).toBe(false);
    expect(volume).toBeGreaterThan(40);
    expect(volume).toBeLessThan(90);
  });

  test("is remembered", () => {
    const kept = storage();
    new Volume(kept).change({ volume: 35, muted: true });
    expect(new Volume(kept)).toMatchObject({ volume: 35, muted: true });
  });

  test("tells everyone who watches", () => {
    const volume = new Volume(storage());
    const seen: [number, boolean][] = [];
    volume.watch(() => seen.push([volume.volume, volume.muted]));
    volume.change({ volume: 20 });
    volume.change({ muted: true });
    expect(seen).toEqual([
      [20, false],
      [20, true],
    ]);
  });

  test("stays between nothing and everything", () => {
    const volume = new Volume(storage());
    volume.change({ volume: 140 });
    expect(volume.volume).toBe(100);
    volume.change({ volume: -3 });
    expect(volume.volume).toBe(0);
  });

  test("nonsense in the storage is ignored", () => {
    const usual = new Volume(storage()).volume;
    for (const sound of ["", "null", "7", "{", '{"volume":"loud"}', '{"volume":400}']) {
      expect(new Volume(storage({ sound }))).toMatchObject({ volume: usual, muted: false });
    }
  });

  test("a browser that keeps nothing is no reason to fail", () => {
    const refuses = () => {
      throw new Error("not allowed");
    };
    const volume = new Volume({ getItem: refuses, setItem: refuses });
    volume.change({ volume: 10 });
    expect(volume.volume).toBe(10);
  });
});
