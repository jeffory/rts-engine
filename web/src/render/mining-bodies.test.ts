import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { DRILLER, HAND, hauler, RIGGER, roadheader, thrower } from "./mining-bodies.ts";
import { bonesIn, giveJoints, WEAPON } from "./soldier/rig.ts";
import { loadGeometry } from "./testing.ts";
import { dress, TEAM, TEXTURE } from "./unit-blocks.ts";
import { ARM, DRUM, GUN, HULL, TURRET, bonesIn as vehicleBones, WHEELS } from "./vehicle/rig.ts";

/** How far a surface reaches, only with what has some bone if one is given. */
function reach(geometry: THREE.BufferGeometry, bone?: number): THREE.Box3 {
  const [at, ids] = [geometry.getAttribute("position"), geometry.getAttribute("boneIds")];
  const box = new THREE.Box3();
  for (let i = 0; i < at.count; i++) {
    if (bone !== undefined && ids.getX(i) !== bone) continue;
    box.expandByPoint(new THREE.Vector3().fromBufferAttribute(at, i));
  }
  return box;
}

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

describe.each([
  ["thrower", thrower, 3.6],
  ["hauler", hauler, 6.4],
  ["roadheader", roadheader, 8.8],
] as const)("the %s", (_, build, long) => {
  const { geometry, rig } = build();
  const all = reach(geometry);

  test("stands on the ground and is as long as it should be", () => {
    expect(all.min.y).toBeGreaterThan(-0.05);
    expect(all.min.y).toBeLessThan(0.05);
    expect(Math.abs(all.max.z - all.min.z - long)).toBeLessThan(0.6);
  });

  test("has its gun and the colour of its team", () => {
    expect(kindsOf(geometry)).toContain(TEAM);
    const gun = reach(geometry, GUN);
    // Shots come out of the front end.
    expect(gun.min.z).toBeGreaterThan(rig.muzzle[2] - 0.1);
    expect(gun.min.z).toBeLessThan(rig.muzzle[2] + 0.4);
    const ids = geometry.getAttribute("boneIds");
    for (let i = 0; i < ids.count; i++) expect(ids.getX(i)).toBeLessThan(vehicleBones(rig));
  });
});

test("the hauler shoots over its cab, and rolls on six wheels", () => {
  const { geometry, rig } = hauler();
  expect(reach(geometry, GUN).min.y).toBeGreaterThan(reach(geometry, HULL).max.y - 0.05);
  expect(rig.wheels).toHaveLength(6);
  rig.wheels.forEach(({ radius }, i) => {
    const tyre = reach(geometry, WHEELS + i);
    expect(tyre.min.y).toBeCloseTo(0, 1);
    expect(tyre.max.y).toBeCloseTo(2 * radius, 1);
  });
});

test("the cutter of the roadheader reaches out ahead of all else", () => {
  const { geometry, rig } = roadheader();
  const drum = reach(geometry, DRUM);
  expect(drum.max.z).toBeLessThan(reach(geometry, TURRET).min.z);
  expect(drum.min.z).toBeLessThan(reach(geometry, HULL).min.z - 0.8);
  expect(drum.min.y).toBeGreaterThan(0.3);
  const [, y, z] = rig.arm?.drum ?? [0, 0, 0];
  const middle = drum.getCenter(new THREE.Vector3());
  expect([middle.y, middle.z].map((v) => v.toFixed(1))).toEqual([y.toFixed(1), z.toFixed(1)]);
  expect(reach(geometry, ARM).min.z).toBeLessThan(-3);
});
