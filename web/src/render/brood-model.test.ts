import { readFile } from "node:fs/promises";
import * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import type { StructureKind } from "../sim/module.ts";
import { type BroodKind, BroodModel, isBrood } from "./brood-model.ts";
import { Life, type Stage } from "./building-life.ts";
import { NUMBERS_PER_BONE } from "./joints.ts";
import { bent, loadShapes } from "./testing.ts";

/** What may stand out over the ground that it blocks, in metres. */
const EAVES = 0.6;
const MOST_TRIANGLES: Record<BroodKind, number> = {
  hive: 6000,
  nest: 3000,
  larder: 5000,
  tunnel_mouth: 3500,
};
/** What is left of each of them, and how high something that broke off may lie, in metres. */
const LEFT: Record<BroodKind, [number, number]> = {
  hive: [3.4, 5],
  nest: [1.9, 1.9],
  larder: [2.4, 3.4],
  tunnel_mouth: [2.4, 3.6],
};
const names = Object.keys(MOST_TRIANGLES) as BroodKind[];

const models = new Map<BroodKind, BroodModel>();
const kinds = new Map<string, StructureKind>();
beforeAll(async () => {
  const shapes = await loadShapes("brood");
  for (const name of names) models.set(name, new BroodModel(name, (shape) => shapes.get(shape)));
  const file = new URL("../../../data/structures.json", import.meta.url);
  for (const [name, kind] of Object.entries(JSON.parse(await readFile(file, "utf8")))) {
    kinds.set(name, { ...(kind as StructureKind), name });
  }
});

const modelOf = (name: BroodKind) => models.get(name) as BroodModel;
const whole = (parts: number): Stage => ({
  grown: 1,
  ruined: 0,
  sprout: new Float32Array(parts).fill(1),
  down: new Float32Array(parts),
});

/** Every point of it in some stage. */
function points(model: BroodModel, stage: Stage, seconds = 0) {
  const bones = new Float32Array(model.bones * NUMBERS_PER_BONE);
  model.pose(bones, stage, { seconds });
  return bent(model.geometry, bones);
}
const top = (all: { y: number }[]) => all.reduce((most, { y }) => Math.max(most, y), -99);
/** How much of it can be seen. */
const volume = (all: { y: number }[]) => all.reduce((sum, { y }) => sum + Math.max(0, y), 0);

describe.each(names)("the %s", (name) => {
  test("is one of the swarm's, and no bunker is", () => {
    expect(isBrood(name)).toBe(true);
    expect(isBrood("bunker")).toBe(false);
  });

  test("stands on the ground that it blocks", () => {
    const [kind, all] = [kinds.get(name) as StructureKind, points(modelOf(name), whole(20))];
    const [w, d] = [kind.width_cm / 200, kind.depth_cm / 200];
    for (const [axis, half] of [
      ["x", w],
      ["z", d],
    ] as const) {
      const [low, high] = [
        all.reduce((least, point) => Math.min(least, point[axis]), 99),
        all.reduce((most, point) => Math.max(most, point[axis]), -99),
      ];
      expect(high).toBeLessThan(half + EAVES);
      expect(low).toBeGreaterThan(-half - EAVES);
      // Nor is there free ground that nobody can walk on.
      expect(high).toBeGreaterThan(half - 1);
      expect(low).toBeLessThan(-half + 1);
    }
  });

  test("has no more triangles than it may have", () => {
    const triangles = (modelOf(name).geometry.getIndex()?.count ?? 0) / 3;
    expect(triangles).toBeGreaterThan(1000);
    expect(triangles).toBeLessThanOrEqual(MOST_TRIANGLES[name]);
  });

  test("grows out of the ground bit by bit", () => {
    const model = modelOf(name);
    const at = (grown: number) => points(model, { ...whole(20), grown });
    expect(top(at(0))).toBeLessThan(0.02);
    const seen = [0, 0.1, 0.25, 0.5, 0.75, 1].map((grown) => volume(at(grown)));
    const all = seen.at(-1) ?? 0;
    seen.slice(1).forEach((much, i) => {
      // The first bit is only a swelling. After that each step can be told from the one before.
      expect(much - (seen[i] ?? 0)).toBeGreaterThan(i === 0 ? 0 : 0.08 * all);
    });
  });

  test("lies as it was put together once it is grown", () => {
    const model = modelOf(name);
    const rest = model.geometry.getAttribute("position");
    // The bubbles of the larder come after all of its parts, and are never still.
    const last = model.parts.at(-1)?.bones.at(-1) ?? 0;
    points(model, whole(20)).forEach(({ x, y, z, bone }, i) => {
      if (bone > last) return;
      expect(Math.hypot(x - rest.getX(i), y - rest.getY(i), z - rest.getZ(i))).toBeLessThan(0.12);
    });
  });

  test("breaks part by part, and what falls lies on it and beside nothing", () => {
    const model = modelOf(name);
    const kind = kinds.get(name) as StructureKind;
    const [w, d] = [kind.width_cm / 200 + EAVES, kind.depth_cm / 200 + EAVES];
    let before = volume(points(model, whole(20)));
    for (let broken = 1; broken <= model.parts.length; broken++) {
      const stage = whole(20);
      stage.down.fill(1, 0, broken);
      const all = points(model, stage);
      const left = volume(all);
      expect(left, `${broken} of them`).toBeLessThan(before);
      before = left;
      const part = model.parts[broken - 1];
      const fallen = all.filter(({ bone }) => bone === part?.bones.at(-1));
      expect(fallen.length).toBeGreaterThan(20);
      for (const { x, z } of fallen) {
        expect(Math.abs(x)).toBeLessThan(w);
        expect(Math.abs(z)).toBeLessThan(d);
      }
      expect(top(fallen)).toBeLessThan(LEFT[name][1]);
      expect(fallen.reduce((least, { y }) => Math.min(least, y), 99)).toBeLessThan(2.6);
    }
  });

  test("is only a heap in the end, which nobody has to climb", () => {
    const model = modelOf(name);
    const stage = { ...whole(20), ruined: 1 };
    stage.down.fill(1);
    expect(top(points(model, stage))).toBeLessThan(LEFT[name][0]);
    // The rubble that the simulation puts there reaches this high.
    expect(top(points(model, stage))).toBeGreaterThan(1.15);
  });

  test("shows whose it is, but not all over", () => {
    const model = modelOf(name);
    const tint = model.geometry.getAttribute("tint");
    const painted = Array.from({ length: tint.count }, (_, i) => tint.getX(i));
    const share = painted.filter((much) => much > 0.5).length / tint.count;
    expect(share).toBeGreaterThan(0.02);
    expect(share).toBeLessThan(0.3);
  });
});

describe("the way into a tunnel mouth", () => {
  const model = () => modelOf("tunnel_mouth");
  const shut = () => {
    const stage = { ...whole(20), ruined: 1 };
    stage.down.fill(1);
    return stage;
  };
  /** The highest point of its earth over some place, and how light it is there. */
  function earthAt(stage: Stage, x: number, z: number): { y: number; light: number } {
    const bones = new Float32Array(model().places * NUMBERS_PER_BONE);
    model().pose(bones, stage, { seconds: 0 });
    const all = bent(model().geometry, bones);
    const [faces, tint] = [
      model().geometry.getIndex()?.array ?? [],
      model().geometry.getAttribute("tint"),
    ];
    const ribs = new Set(model().parts.flatMap((part) => part.bones));
    let best = { y: -99, light: 1 };
    for (let t = 0; t < faces.length; t += 3) {
      const three = [0, 1, 2].map((k) => faces[t + k] ?? 0);
      const [a, b, c] = three.map((i) => all[i]);
      if (!a || !b || !c || ribs.has(a.bone)) continue;
      const area = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z);
      if (Math.abs(area) < 1e-9) continue;
      const v = ((x - a.x) * (c.z - a.z) - (c.x - a.x) * (z - a.z)) / area;
      const w = ((b.x - a.x) * (z - a.z) - (x - a.x) * (b.z - a.z)) / area;
      if (v < 0 || w < 0 || v + w > 1) continue;
      const y = a.y + v * (b.y - a.y) + w * (c.y - a.y);
      if (y <= best.y) continue;
      const [la = 0, lb = 0, lc = 0] = three.map((i) => tint.getY(i));
      const much = bones[model().bones * NUMBERS_PER_BONE + a.bone] ?? 0;
      best = { y, light: much * (la + v * (lb - la) + w * (lc - la)) };
    }
    return best;
  }

  test("is open to the front, and black further in", () => {
    for (const x of [-1, 0, 1]) {
      for (const z of [-2.6, -2.2, -1.6, -1, -0.5]) {
        expect(earthAt(whole(20), x, z).y, `${x} ${z}`).toBeLessThan(0.3);
      }
      expect(earthAt(whole(20), x, -2.4).light).toBeGreaterThan(0.6);
      expect(earthAt(whole(20), x, -0.6).light).toBeLessThan(0.06);
    }
  });

  test("goes below a roof of earth that one can walk under", () => {
    const roof = earthAt(whole(20), 0, 1.4);
    expect(roof.y).toBeGreaterThan(2);
    expect(roof.y).toBeLessThan(3.4);
    expect(roof.light).toBeGreaterThan(0.6);
  });

  test("has ribs over it that are highest in front, and meet over the middle", () => {
    const all = points(model(), whole(20));
    const ribs = model().parts.map(({ bones }) => {
      const own = all.filter(({ bone }) => bones.includes(bone));
      return {
        high: top(own),
        z: own[0]?.z ?? 0,
        in: Math.min(...own.map(({ x }) => Math.abs(x))),
      };
    });
    expect(ribs.length).toBeGreaterThanOrEqual(10);
    const highest = ribs.toSorted((a, b) => a.z - b.z).map(({ high }) => high);
    expect(highest[0]).toBeGreaterThan(4.2);
    expect(Math.max(...highest)).toBeLessThan(4.8);
    expect(highest.at(-1)).toBeLessThan(0.7 * (highest[0] ?? 0));
    for (const rib of ribs) expect(rib.in).toBeLessThan(0.5);
  });

  test("is not there at all before anybody has begun to dig", () => {
    for (const covered of [0, 1]) {
      const none = { ...whole(20), grown: 0, sprout: new Float32Array(20), covered };
      const seen = points(model(), none).filter(
        ({ x, y, z }) => y > -0.05 && Math.hypot(x, z) > 0.05,
      );
      expect(seen).toEqual([]);
    }
  });

  test("has earth over it while it is opened from below, which breaks open then", () => {
    const at = (grown: number, covered: number) =>
      earthAt({ ...whole(20), grown, covered }, 0, 0.1);
    for (const grown of [0.08, 0.15, 0.25]) {
      expect(at(grown, 0).light).toBeLessThan(0.06);
      const swollen = at(grown, 1);
      expect(swollen.light).toBeGreaterThan(0.8);
      expect(swollen.y).toBeGreaterThan(at(grown, 0).y + 1.2 * grown);
    }
    expect(at(0.45, 0.02).light).toBeLessThan(0.06);
    expect(top(points(model(), { ...whole(20), grown: 0, covered: 1 }))).toBeLessThan(0.02);
    // Nothing jumps as it falls in.
    const model0 = points(model(), { ...whole(20), grown: 0.3, covered: 0.6 });
    const model1 = points(model(), { ...whole(20), grown: 0.3, covered: 0.58 });
    model0.forEach(({ y }, i) => {
      expect(Math.abs(y - (model1[i]?.y ?? 0))).toBeLessThan(0.1);
    });
  });

  test("is filled with earth once it is destroyed", () => {
    for (const [x, z] of [
      [0, -0.6],
      [0.8, 0],
      [-0.8, 0.4],
    ] as const) {
      const { y, light } = earthAt(shut(), x, z);
      expect(y).toBeGreaterThan(0.4);
      expect(light).toBeGreaterThan(0.3);
    }
  });
});

describe("the life of a nest", () => {
  const parts = 12;
  const life = (seed = 7) => new Life(modelOf("nest").plan, seed);
  const fallen = (one: Life) => one.stage.down.filter((down) => down === 1).length;
  const run = (one: Life, seconds: number, goal: Parameters<Life["advance"]>[0]) => {
    for (let t = 0; t < seconds; t += 1 / 60) one.advance(goal, 1 / 60);
  };

  test("is as far as it is when it comes into sight", () => {
    const one = life();
    one.settle({ grown: 0.6, health: 100, ruined: false });
    expect(one.stage.grown).toBe(0.6);
    one.settle({ grown: 1, health: 45, ruined: false });
    expect(fallen(one)).toBe(6);
  });

  test("grows without jumps, and keeps up", () => {
    const one = life();
    one.settle({ grown: 0, health: 100, ruined: false });
    let before = 0;
    for (let t = 0; t < 25; t += 1 / 60) {
      // The simulation tells it in whole percent.
      one.advance({ grown: Math.floor(t * 4) / 100, health: 100, ruined: false }, 1 / 60);
      expect(one.stage.grown - before).toBeLessThan(0.004);
      before = one.stage.grown;
    }
    expect(before).toBeGreaterThan(0.97);
  });

  test("loses the more, the less health it has, and never all of it", () => {
    const lost = [100, 92, 80, 50, 20, 1].map((health) => {
      const one = life();
      one.settle({ grown: 1, health, ruined: false });
      return fallen(one);
    });
    expect(lost).toEqual(lost.toSorted((a, b) => a - b));
    expect(lost[0]).toBe(0);
    expect(lost.at(-1)).toBe(parts - 1);
  });

  test("lets a part that has begun to fall lie down", () => {
    const one = life();
    one.settle({ grown: 1, health: 100, ruined: false });
    run(one, 0.3, { grown: 1, health: 90, ruined: false });
    const falling = one.stage.down.findIndex((down) => down > 0);
    expect(falling).toBeGreaterThanOrEqual(0);
    expect(one.stage.down[falling]).toBeLessThan(1);
    run(one, 0.9, { grown: 1, health: 90, ruined: false });
    expect(one.stage.down[falling]).toBe(1);
  });

  test("grows again what has healed", () => {
    const one = life();
    one.settle({ grown: 1, health: 50, ruined: false });
    run(one, 1, { grown: 1, health: 100, ruined: false });
    expect(one.stage.sprout.some((much) => much > 0 && much < 1)).toBe(true);
    run(one, 9, { grown: 1, health: 100, ruined: false });
    expect([...one.stage.sprout]).toEqual(new Array(parts).fill(1));
    expect(fallen(one)).toBe(0);
  });

  test("falls down one part after the other when it is destroyed", () => {
    const one = life();
    one.settle({ grown: 1, health: 30, ruined: false });
    run(one, 0.8, { grown: 1, health: 0, ruined: true });
    const soon = fallen(one);
    expect(soon).toBeLessThan(parts);
    run(one, 3.2, { grown: 1, health: 0, ruined: true });
    expect(fallen(one)).toBe(parts);
    expect(one.stage.ruined).toBe(1);
    expect(one.still).toBe(true);
  });

  test("differs from one to the next", () => {
    const order = (seed: number) => {
      const one = life(seed);
      one.settle({ grown: 1, health: 60, ruined: false });
      return [...one.stage.down].join();
    };
    expect(new Set([1, 2, 3, 4, 5].map(order)).size).toBeGreaterThan(3);
  });
});

describe("the earth around it", () => {
  test.each(names)("joins the %s to a slope without a gap", (name) => {
    const model = modelOf(name);
    const slope = (x: number, z: number) => 4 + 0.05 * x - 0.04 * z + 0.12 * Math.sin(x + z);
    const lies = model.lieOn(slope);
    const geometry = model.earth.skirt();
    model.earth.drape(geometry, 1, lies, slope);
    const at = geometry.getAttribute("position");
    const place = new THREE.Vector3();
    let [out, inside] = [0, 0];
    for (let i = 0; i < at.count; i++) {
      place.fromBufferAttribute(at, i);
      const [away, over] = [Math.hypot(place.x, place.z), place.y - slope(place.x, place.z)];
      // Its edge is in the ground, and nothing stands far out of it.
      if (away > model.rim + 1.1) {
        expect(over).toBeLessThan(0);
        out++;
      }
      if (away < model.rim) inside++;
      expect(over).toBeLessThan(1.4);
    }
    expect(out).toBeGreaterThan(20);
    expect(inside).toBeGreaterThan(20);
  });
});
