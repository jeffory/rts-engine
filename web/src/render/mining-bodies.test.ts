import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { DRILLER, HAND, RIGGER } from "./mining-bodies.ts";
import { bonesIn, giveJoints, WEAPON } from "./soldier/rig.ts";
import { loadGeometry } from "./testing.ts";
import { dress, TEAM, TEXTURE } from "./unit-blocks.ts";

/** What each point is: textured, of its own colour or in that of the team. */
function kindsOf(geometry: THREE.BufferGeometry): number[] {
  const tint = geometry.getAttribute("tint");
  return Array.from({ length: tint.count }, (_, i) => tint.getW(i));
}

describe.each([
  ["hand", "rifleman", HAND],
  ["driller", "rifleman", DRILLER],
  ["rigger", "engineer", RIGGER],
] as const)("a %s", async (name, model, gear) => {
  const bare = await loadGeometry(model);
  const points = bare.getAttribute("position").count;
  bare.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(points * 3), 3));
  bare.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(points * 2), 2));
  const rig = giveJoints(name, bare);
  const worn = dress(bare, gear.blocks(), gear.without);

  test("wears blocks over a body, some in the colour of its team", () => {
    const kinds = kindsOf(worn);
    expect(kinds.slice(0, points).every((kind) => kind === TEXTURE)).toBe(true);
    expect(kinds.slice(points)).not.toContain(TEXTURE);
    expect(kinds).toContain(TEAM);
    const ids = worn.getAttribute("boneIds");
    for (let i = points; i < ids.count; i++) expect(ids.getX(i)).toBeLessThan(bonesIn(rig));
  });

  test("holds a weapon made of blocks instead of the one in the model", () => {
    const ids = worn.getAttribute("boneIds");
    const drawn = new Set(worn.getIndex()?.array);
    const held = [...drawn].filter((i) => ids.getX(i) === WEAPON);
    expect(held.length).toBeGreaterThan(20);
    expect(held.every((i) => i >= points)).toBe(true);
  });
});
