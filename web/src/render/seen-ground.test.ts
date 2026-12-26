import * as THREE from "three";
import { beforeEach, describe, expect, test } from "vitest";
import { SeenGround } from "./seen-ground.ts";

/** Four cells, and how well each is seen. The ground around them is the same. */
const picture = (...cells: number[]) => Uint8Array.from(cells.flatMap((cell) => [cell, cell]));

let seen: SeenGround;
const all = () => [seen.at(0, 0), seen.at(1, 0), seen.at(0, 1), seen.at(1, 1)];
beforeEach(() => {
  seen = new SeenGround(new THREE.Texture());
});

describe("which ground is shown as seen", () => {
  test("a new battle shows at once what is seen", () => {
    seen.take(picture(255, 0, 0, 255), true, true);
    expect(all()).toEqual([1, 0, 0, 1]);
    expect(seen).toMatchObject({ size: 2, foggy: true });
    // The nearest cell counts for a place beside the map.
    expect(seen.at(-3, 0.5)).toBe(1);
  });

  test("a map of another size is a change, also if nothing of it is seen", () => {
    seen.take(picture(255), true, true);
    const { version } = seen;
    seen.take(picture(0, 0, 0, 0), true, true);
    expect(all()).toEqual([0, 0, 0, 0]);
    expect(seen.version).toBeGreaterThan(version);
  });

  test("ground comes into sight quickly and leaves it slowly", () => {
    seen.take(picture(255, 0, 0, 255), true, true);
    seen.take(picture(0, 255, 0, 255), true, false);
    seen.advance(0.1, 0);
    const [goes = 0, comes = 0, dark, lit] = all();
    expect(comes).toBeGreaterThan(0.4);
    expect(comes).toBeLessThan(0.6);
    expect(goes).toBeGreaterThan(0.75);
    expect([dark, lit]).toEqual([0, 1]);
    expect(seen.settled).toBe(false);
    for (let i = 0; i < 100; i++) seen.advance(0.05, 0);
    expect(all()).toEqual([0, 1, 0, 1]);
    expect(seen.settled).toBe(true);
  });

  test("a change is over soon, so that a pause is one", () => {
    seen.take(picture(255, 0, 0, 255), true, true);
    seen.take(picture(0, 255, 0, 0), true, false);
    for (let i = 0; i < 39; i++) seen.advance(1 / 60, 0);
    expect(all()).toEqual([0, 1, 0, 0]);
    expect(seen.settled).toBe(true);
  });

  test("clouds go with the time of the battle", () => {
    const material = new THREE.Material();
    seen.cover(material);
    const shader = { uniforms: {}, vertexShader: "", fragmentShader: "" };
    material.onBeforeCompile(shader as never, undefined as never);
    const { seenHow } = shader.uniforms as { [name: string]: THREE.IUniform<THREE.Vector3> };
    seen.advance(1, 0);
    expect(seenHow?.value.y).toBe(0);
    seen.advance(1, 2);
    expect(seenHow?.value.y).toBe(2);
  });

  test("tells whoever draws it only about real changes", () => {
    seen.take(picture(255, 0, 0, 255), true, true);
    const { version } = seen;
    seen.take(picture(255, 0, 0, 255), true, false);
    seen.advance(0.1, 0);
    expect(seen.version).toBe(version);
    seen.take(picture(255, 0, 0, 0), true, false);
    seen.advance(0.1, 0);
    expect(seen.version).toBeGreaterThan(version);
  });

  test("a battle on a larger map has nothing left of the one before", () => {
    seen.take(picture(255, 255, 255, 255), false, true);
    const cells = new Uint8Array(2 * 16);
    seen.take(cells, true, true);
    expect(seen.size).toBe(4);
    expect(seen.at(0, 0)).toBe(0);
  });
});
