import { expect, test } from "vitest";
import { BONE_NUMBERS } from "./soldier/pose.ts";
import { boneTexture, uploadBones } from "./unit-material.ts";

test("only the bones in use are sent, each part within one row", () => {
  const texture = boneTexture(1024);
  expect(texture.image.data?.length).toBe(1024 * BONE_NUMBERS);
  const row = 4 * texture.image.width;

  uploadBones(texture, 70);
  let sent = 0;
  for (const { start, count } of texture.updateRanges) {
    expect(start).toBe(sent);
    expect(Math.floor(start / row)).toBe(Math.floor((start + count - 1) / row));
    sent += count;
  }
  expect(sent).toBe(70 * BONE_NUMBERS);
});

test("nothing is sent when nobody is in view", () => {
  const texture = boneTexture(64);
  const before = texture.version;
  uploadBones(texture, 0);
  expect(texture.updateRanges).toEqual([]);
  expect(texture.version).toBe(before);
});
