import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { loadGeometry } from "../testing.ts";
import { addBlocks, BREAKER } from "./blocks.ts";
import { ARM, giveJoints, HOOD } from "./rig.ts";

const bare = await loadGeometry("creature");

describe("blocks on a creature", () => {
  const points = bare.getAttribute("position").count;
  bare.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(points * 3), 3));
  const colours = Float32Array.from({ length: points * 2 }, (_, i) => i / (points * 2));
  bare.setAttribute("uv", new THREE.BufferAttribute(colours, 2));
  giveJoints(bare);
  const all = addBlocks(bare, BREAKER);

  test("leave the creature as it was", () => {
    const [before, after] = [bare.getAttribute("position"), all.getAttribute("position")];
    expect(after.count).toBeGreaterThan(points);
    for (let i = 0; i < points; i += 97) expect(after.getX(i)).toBe(before.getX(i));
    expect(all.getIndex()?.count).toBeGreaterThan(bare.getIndex()?.count ?? 0);
  });

  test("each move with one bone: two hammers and a hood", () => {
    const [ids, shares] = [all.getAttribute("boneIds"), all.getAttribute("boneShares")];
    const bones = new Set<number>();
    for (let i = points; i < ids.count; i++) {
      expect(shares.getX(i)).toBe(1);
      bones.add(ids.getX(i));
    }
    expect(bones).toEqual(new Set([HOOD, ARM[0] + 2, ARM[1] + 2]));
  });

  test("have one colour each, which the creature has somewhere", () => {
    const uv = all.getAttribute("uv");
    const seen = new Set<number>();
    for (let i = points; i < uv.count; i++) seen.add(uv.getX(i));
    expect(seen.size).toBeLessThanOrEqual(BREAKER.length);
    for (const u of seen) expect(colours).toContain(u);
  });

  test("the hammers stand on the ground and not in it", () => {
    const at = all.getAttribute("position");
    let lowest = Infinity;
    for (let i = points; i < at.count; i++) lowest = Math.min(lowest, at.getY(i));
    expect(lowest).toBeGreaterThan(-0.05);
    expect(lowest).toBeLessThan(0.1);
  });
});
