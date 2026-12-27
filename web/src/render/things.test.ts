import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { beforeAll, describe, expect, test } from "vitest";
import { joinData, SimModule, type StructureKind } from "../sim/module.ts";
import { LIGHT, lightOf, THINGS, type Thing } from "./things.ts";

/** Half of a soldier with everything on the back, and of the way that they need. */
const BODY_M = 0.32;
/** From somebody at a port to where they are drawn while one looks in. See `BACK_M`. */
const BACK_M = 1.45;
const DOOR_M = 0.55;

type Box = [left: number, right: number, front: number, back: number];
const kinds = new Map<string, StructureKind>();
const sizes = new Map<string, Box>();
const tops = new Map<string, number>();

beforeAll(async () => {
  const file = (path: string) => readFile(new URL(`../../${path}`, import.meta.url));
  const sim = await SimModule.create(new Uint8Array(await file("generated/sim.wasm")));
  const names = ["units", "weapons", "structures", "works", "movement"];
  const data = names.map(async (name) => [name, String(await file(`../data/${name}.json`))]);
  const scenario = { name: "x", seed: 1, ticks: 10, map: { size_m: 64 }, units: [] };
  sim.load(joinData(Object.fromEntries(await Promise.all(data))), JSON.stringify(scenario));
  for (const kind of sim.info().structures) kinds.set(kind.name, kind);
  const glb = await new NodeIO().readBinary(
    new Uint8Array(await file("src/models/bunker_things.glb")),
  );
  for (const node of glb.getRoot().listNodes()) {
    const at = node.getMesh()?.listPrimitives()[0]?.getAttribute("POSITION");
    if (!at) continue;
    const [min, max] = [at.getMin([]), at.getMax([])];
    tops.set(node.getName(), max[1] ?? 0);
    sizes.set(node.getName(), [min[0] ?? 0, max[0] ?? 0, min[2] ?? 0, max[2] ?? 0]);
  }
});

/** How far a point of the floor is from a thing. */
function gap({ name, x, z, turn }: Thing, [px, pz]: [number, number]): number {
  const [left, right, front, back] = sizes.get(name) ?? [0, 0, 0, 0];
  const angle = (turn * Math.PI) / 180;
  const [dx, dz] = [px - x, pz - z];
  // Clockwise as seen from above, so back again.
  const [u, v] = [
    dx * Math.cos(angle) + dz * Math.sin(angle),
    -dx * Math.sin(angle) + dz * Math.cos(angle),
  ];
  return Math.hypot(Math.max(left - u, 0, u - right), Math.max(front - v, 0, v - back));
}

describe.each(Object.entries(THINGS))("what is in the %s", (name, things) => {
  const kind = () => {
    const found = kinds.get(name);
    if (!found) throw new Error(name);
    return found;
  };
  const least = (at: [number, number]) => Math.min(...things.map((thing) => gap(thing, at)));

  test("is all in the file", () => {
    for (const thing of things) expect(sizes.has(thing.name), thing.name).toBe(true);
  });

  test("stands inside the walls", () => {
    const [w, d] = [kind().width_cm / 200, kind().depth_cm / 200];
    for (const { name: what, x, z, turn } of things) {
      const [left, right, front, back] = sizes.get(what) ?? [0, 0, 0, 0];
      const angle = (turn * Math.PI) / 180;
      for (const u of [left, right]) {
        for (const v of [front, back]) {
          const px = x + u * Math.cos(angle) - v * Math.sin(angle);
          const pz = z + u * Math.sin(angle) + v * Math.cos(angle);
          expect(Math.abs(px), what).toBeLessThan(w - 0.05);
          expect(Math.abs(pz), what).toBeLessThan(d - 0.05);
        }
      }
    }
  });

  test("is in nobody's way who shoots out", () => {
    for (const [right, front, facesRight, facesFront] of kind().ports) {
      const at = (back: number): [number, number] => [
        right / 100 - facesRight * back,
        -(front / 100 - facesFront * back),
      ];
      // Where they stand, and between them and the wall.
      for (const back of [BACK_M, 1.2]) {
        expect(least(at(back)), `${right}, ${front}`).toBeGreaterThan(BODY_M);
      }
    }
  });

  test("is in nobody's way who comes in", () => {
    const { places, door, depth_cm } = kind();
    if (!places || !door) throw new Error("nobody can come in");
    expect(places.length).toBeGreaterThanOrEqual(4);
    const [right, front, facesRight, facesFront] = door;
    // They come in straight, and turn 0.9 m behind the wall.
    const before = Math.abs(front) / 100 - depth_cm / 200;
    const hall = [
      right / 100 - facesRight * (before + 0.9),
      -(front / 100 - facesFront * (before + 0.9)),
    ] as const;
    for (const [placeRight, placeFront] of places) {
      const to = [placeRight / 100, -placeFront / 100] as const;
      for (const share of [0, 0.25, 0.5, 0.75, 1]) {
        const at: [number, number] = [
          hall[0] + (to[0] - hall[0]) * share,
          hall[1] + (to[1] - hall[1]) * share,
        ];
        expect(least(at), `${placeRight}, ${placeFront}, ${share}`).toBeGreaterThan(BODY_M);
      }
    }
    for (const aside of [-DOOR_M, 0, DOOR_M]) {
      const at: [number, number] = [hall[0] + aside * facesFront, hall[1] + aside * facesRight];
      expect(least(at)).toBeGreaterThan(0.2);
    }
  });

  test("stands on the floor, or on top of something else", () => {
    for (const thing of things.filter(({ high }) => high)) {
      const below = things.find((it) => it !== thing && gap(it, [thing.x, thing.z]) === 0);
      const top = tops.get(below?.name ?? "") ?? 0;
      expect(Math.abs(top - (thing.high ?? 0)), thing.name).toBeLessThan(0.05);
    }
  });

  test("lights the floor around a lamp, and not the walls", () => {
    const light = LIGHT[name];
    if (!light) return;
    const [w, d] = [kind().width_cm / 200, kind().depth_cm / 200];
    expect(light.walls[0]).toBeLessThan(w - 0.1);
    expect(light.walls[1]).toBeLessThan(d - 0.1);
    const shape = lightOf(things, light);
    const [at, colour] = [shape.getAttribute("position"), shape.getAttribute("color")];
    const lamp = things.find((it) => it.name === "lamp");
    const floor = Array.from({ length: at.count }, (_, i) => i).filter((i) => at.getY(i) < 0.1);
    const away = (i: number) =>
      Math.hypot(at.getX(i) - (lamp?.x ?? 0), at.getZ(i) - (lamp?.z ?? 0));
    const sorted = floor.sort((a, b) => away(a) - away(b));
    expect(colour.getX(sorted[0] ?? 0)).toBeGreaterThan(0.1);
    expect(colour.getX(sorted.at(-1) ?? 0)).toBe(0);
  });

  test("does not stand in each other", () => {
    const low = things.filter(({ high }) => !high);
    low.forEach((one, i) => {
      for (const other of low.slice(i + 1)) {
        const [left, right, front, back] = sizes.get(one.name) ?? [0, 0, 0, 0];
        const angle = (one.turn * Math.PI) / 180;
        for (const u of [left, 0, right]) {
          for (const v of [front, 0, back]) {
            const at: [number, number] = [
              one.x + u * Math.cos(angle) - v * Math.sin(angle),
              one.z + u * Math.sin(angle) + v * Math.cos(angle),
            ];
            expect(gap(other, at), `${one.name}, ${other.name}`).toBeGreaterThan(0);
          }
        }
      }
    });
  });
});
