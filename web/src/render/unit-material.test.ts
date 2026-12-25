import { describe, expect, test } from "vitest";
import { Skeletons } from "./unit-material.ts";

describe.each([10, 20])("skeletons of %i bones", (bones) => {
  test("have room for every copy, in a texture that any graphics card takes", () => {
    const skeletons = new Skeletons(1024, bones);
    expect(skeletons.at(1)).toBe(bones * 12);
    expect(skeletons.numbers.length).toBeGreaterThanOrEqual(skeletons.at(1024));
    const { width, height } = skeletons.texture.image;
    expect(Math.max(width, height)).toBeLessThanOrEqual(2048);
  });

  test("are sent only as far as they are in use, each part within one row", () => {
    const skeletons = new Skeletons(1024, bones);
    const row = 4 * skeletons.texture.image.width;
    skeletons.upload(70);
    let sent = 0;
    for (const { start, count } of skeletons.texture.updateRanges) {
      expect(start).toBe(sent);
      expect(Math.floor(start / row)).toBe(Math.floor((start + count - 1) / row));
      sent += count;
    }
    expect(sent).toBe(skeletons.at(70));
  });

  test("are not sent when nobody is in view", () => {
    const skeletons = new Skeletons(64, bones);
    const before = skeletons.texture.version;
    skeletons.upload(0);
    expect(skeletons.texture.updateRanges).toEqual([]);
    expect(skeletons.texture.version).toBe(before);
  });
});
