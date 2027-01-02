import { readFile } from "node:fs/promises";
import * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { DESIGNS } from "./assembled-kinds.ts";
import { type AssembledKind, AssembledModel, isAssembled } from "./assembled-model.ts";
import { Life, type Stage } from "./building-life.ts";
import { NUMBERS_PER_BONE } from "./joints.ts";
import { bent, loadShapes } from "./testing.ts";

/** What stands on a slab. The roost grows, and has tests of its own below. */
type Built = Exclude<AssembledKind, "roost">;
const MOST_TRIANGLES: Record<Built, number> = {
  headquarters: 6300,
  shift_house: 3200,
  conversion_yard: 4600,
  crusher: 4600,
  rivet_tower: 3000,
  hoist: 5600,
  landing_pad: 5600,
};
/** How high each of them is when it stands, and what may be left of it, in metres. */
const TALL: Record<Built, [number, number]> = {
  headquarters: [15.5, 18.5],
  shift_house: [6, 8.5],
  conversion_yard: [9, 11.5],
  crusher: [6.8, 7.6],
  rivet_tower: [7, 8],
  hoist: [6.6, 7.4],
  landing_pad: [3.3, 3.9],
};
const names = Object.keys(MOST_TRIANGLES) as Built[];

const models = new Map<AssembledKind, AssembledModel>();
beforeAll(async () => {
  const guild = await loadShapes("guild");
  for (const name of [...names, "roost"] as const) {
    const own = ["hoist", "landing_pad", "roost"].includes(name);
    const shapes = own ? await loadShapes(name) : guild;
    models.set(name, new AssembledModel(name, (shape) => shapes.get(shape)));
  }
});

const modelOf = (name: AssembledKind) => models.get(name) as AssembledModel;
const REST = { seconds: 0, worked: 0, turned: 0, lift: 1, facing: 0 };

const pose = (model: AssembledModel, stage: Stage, work = REST) => {
  const bones = new Float32Array(model.places * NUMBERS_PER_BONE);
  model.pose(bones, stage, work);
  return bones;
};
/** Every point that one can see. What is not there yet is as small as a point. */
function points(model: AssembledModel, stage: Stage, work = REST) {
  const bones = pose(model, stage, work);
  const of = model.geometry.getAttribute("boneIds");
  return bent(model.geometry, bones).filter((_, i) => sizeOf(bones, of.getX(i)) > 0.001);
}
function sizeOf(bones: Float32Array, bone: number): number {
  const m = bones.slice(bone * NUMBERS_PER_BONE, bone * NUMBERS_PER_BONE + 12);
  return Math.max(...[0, 1, 2].map((c) => Math.hypot(m[c] ?? 1, m[4 + c] ?? 1, m[8 + c] ?? 1)));
}
/** How it looks when it has been so far for a while. */
const settled = (model: AssembledModel, grown: number, health = 100, ruined = false) => {
  const life = new Life(model.plan, 3);
  life.settle({ grown, health, ruined });
  return life.stage;
};
/** The parts that one sees and that rest on nothing, not even by way of others. */
function hanging(model: AssembledModel, stage: Stage, work = REST): string[] {
  const bones = pose(model, stage, work);
  const of = model.geometry.getAttribute("boneIds");
  const boxes = new Map<number, THREE.Box3>();
  bent(model.geometry, bones).forEach(({ x, y, z }, i) => {
    const bone = of.getX(i);
    if (sizeOf(bones, bone) < 0.001) return;
    const box = boxes.get(bone) ?? new THREE.Box3();
    boxes.set(bone, box.expandByPoint(new THREE.Vector3(x, y, z)));
  });
  // Whatever touches something that is held is held as well.
  const loose = new Set(boxes.keys());
  const holdBy = (box: THREE.Box3) => {
    loose.delete([...boxes].find(([, one]) => one === box)?.[0] ?? -1);
    const wide = box.clone().expandByScalar(0.2);
    for (const bone of [...loose]) {
      const other = boxes.get(bone);
      if (loose.has(bone) && other && wide.intersectsBox(other)) holdBy(other);
    }
  };
  for (const box of boxes.values()) if (box.min.y < 0.6) holdBy(box);
  return model.parts.filter(({ bone }) => loose.has(bone)).map((part) => part.name);
}
const top = (all: { y: number }[]) => all.reduce((most, { y }) => Math.max(most, y), -99);
const reach = (all: { x: number; z: number }[], axis: "x" | "z") =>
  all.reduce((most, point) => Math.max(most, Math.abs(point[axis])), 0);
const lights = (model: AssembledModel, bones: Float32Array) =>
  bones.slice(model.bones * NUMBERS_PER_BONE, model.bones * NUMBERS_PER_BONE + model.bones);

test("knows its own", () => {
  expect(names.every(isAssembled)).toBe(true);
  expect(isAssembled("hive")).toBe(false);
});

describe.each(names)("the %s", (name) => {
  test("is as large as the rules say", async () => {
    const file = new URL("../../../data/structures.json", import.meta.url);
    const { width_cm, depth_cm } = JSON.parse(await readFile(file, "utf8"))[name];
    expect(DESIGNS[name].footprint).toEqual([width_cm / 100, depth_cm / 100]);
  });

  test("stands on the ground that it blocks", () => {
    const all = points(modelOf(name), settled(modelOf(name), 1));
    const [w, d] = DESIGNS[name].footprint;
    for (const [axis, half] of [
      ["x", w / 2],
      ["z", d / 2],
    ] as const) {
      expect(reach(all, axis)).toBeGreaterThan(half - 0.4);
      expect(reach(all, axis)).toBeLessThan(half + 0.7);
    }
    const [least, most] = TALL[name];
    expect(top(all)).toBeGreaterThan(least);
    expect(top(all)).toBeLessThan(most);
    // A slope never shows what is below its foundation.
    expect(all.reduce((low, { y }) => Math.min(low, y), 99)).toBeLessThan(-1.3);
  });

  test("costs no more than it may", () => {
    const { geometry, bones } = modelOf(name);
    expect((geometry.getIndex()?.count ?? 0) / 3).toBeLessThan(MOST_TRIANGLES[name]);
    expect(bones).toBeLessThan(64);
  });

  test("is bolted together from the ground up", () => {
    const model = modelOf(name);
    const { parts } = model.plan;
    expect(parts[0]?.starts).toBeGreaterThan(0);
    expect(parts[0]?.starts).toBeLessThan(0.02);
    expect(parts.every(({ starts }) => starts < 0.97)).toBe(true);
    // Nothing for a long time would look as if nobody worked on it.
    const times = parts.map(({ starts }) => starts).sort((a, b) => a - b);
    const waits = times.map((time, i) => time - (times[i - 1] ?? 0));
    expect(Math.max(...waits)).toBeLessThan(0.13);
    const heights = [0.05, 0.3, 0.6, 1].map((grown) => top(points(model, settled(model, grown))));
    expect(heights[0]).toBeLessThan(1);
    expect(heights[3]).toBeGreaterThan(0.6 * (TALL[name][0] ?? 0) + (heights[0] ?? 0));
    for (let i = 1; i < heights.length; i++) {
      expect(heights[i]).toBeGreaterThanOrEqual((heights[i - 1] ?? 0) - 0.01);
    }
  });

  test("shows nothing of a part before its time", () => {
    const model = modelOf(name);
    const bones = pose(model, settled(model, 0));
    for (let bone = 0; bone < model.bones; bone++) {
      expect(sizeOf(bones, bone)).toBeLessThan(0.001);
    }
  });

  test("comes apart bit by bit, and stands until the end", () => {
    const model = modelOf(name);
    const whole = top(points(model, settled(model, 1)));
    const broken = [80, 50, 20].map(
      (health) => settled(model, 1, health).down.filter((down) => down === 1).length,
    );
    expect(broken[0]).toBeGreaterThan(0);
    expect(broken[1]).toBeGreaterThan(broken[0] ?? 0);
    expect(broken[2]).toBeGreaterThan(broken[1] ?? 0);
    expect(top(points(model, settled(model, 1, 1)))).toBeGreaterThan(whole - 1.5);
  });

  test("leaves nothing in the air, however far it is built or broken", () => {
    const model = modelOf(name);
    for (let grown = 0.05; grown <= 1; grown += 0.05) {
      expect(hanging(model, settled(model, grown)), `built to ${grown}`).toEqual([]);
    }
    for (let seed = 0; seed < 12; seed++) {
      for (const health of [85, 65, 45, 25, 5]) {
        const life = new Life(model.plan, seed);
        life.settle({ grown: 1, health, ruined: false });
        expect(hanging(model, life.stage), `${seed} at ${health}`).toEqual([]);
      }
    }
  });

  test("brings every part along what carries it, and not through the air", () => {
    const model = modelOf(name);
    const life = new Life(model.plan, 3);
    for (let t = 0; t < 10; t += 0.2) {
      life.advance({ grown: 1, health: 100, ruined: false }, 0.2);
      expect(hanging(model, life.stage), `after ${t.toFixed(1)} s`).toEqual([]);
    }
  });

  test("does not sweep through its neighbours while it is built", () => {
    const model = modelOf(name);
    const life = new Life(model.plan, 3);
    const [w, d] = DESIGNS[name].footprint;
    for (let t = 0; t < 10; t += 0.2) {
      life.advance({ grown: 1, health: 100, ruined: false }, 0.2);
      const all = points(model, life.stage);
      // Only walls lie on the ground outside before they are tipped up.
      const high = all.filter(({ y }) => y > 4.5);
      expect(reach(all, "x") - w / 2, `at ${t.toFixed(1)} s`).toBeLessThan(3.7);
      expect(reach(all, "z") - d / 2, `at ${t.toFixed(1)} s`).toBeLessThan(3.7);
      expect(reach(high, "x") - w / 2, `above at ${t.toFixed(1)} s`).toBeLessThan(0.5);
    }
  });

  test("lies low when it is destroyed, on its own ground and dark", () => {
    const model = modelOf(name);
    const stage = settled(model, 1, 0, true);
    const all = points(model, stage);
    const whole = top(points(model, settled(model, 1)));
    expect(top(all)).toBeLessThan(Math.min(5, 0.55 * whole));
    expect(reach(all, "x")).toBeLessThan(13);
    expect(reach(all, "z")).toBeLessThan(13);
    const dark = lights(model, pose(model, stage));
    expect(dark.every((light) => light < 0.8)).toBe(true);
  });

  test("shows whose it is from above", () => {
    const { geometry } = modelOf(name);
    const [at, facing, tint, faces] = [
      geometry.getAttribute("position"),
      geometry.getAttribute("normal"),
      geometry.getAttribute("tint"),
      geometry.getIndex()?.array ?? [],
    ];
    let [seen, all] = [0, 0];
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let t = 0; t < faces.length; t += 3) {
      const three = [faces[t] ?? 0, faces[t + 1] ?? 0, faces[t + 2] ?? 0] as const;
      if (Math.min(...three.map((i) => facing.getY(i))) < 0.7) continue;
      a.fromBufferAttribute(at, three[0]);
      b.fromBufferAttribute(at, three[1]).sub(a);
      c.fromBufferAttribute(at, three[2]).sub(a);
      const area = b.cross(c).length() / 2;
      all += area;
      if (three.every((i) => tint.getX(i) > 0.9)) seen += area;
    }
    const [w, d] = DESIGNS[name].footprint;
    // A few plates, not the whole roof.
    expect(seen / (w * d)).toBeGreaterThan(0.05);
    expect(seen / (w * d)).toBeLessThan(0.2);
    expect(all).toBeGreaterThan(seen);
  });

  test("knows where its paint ends", () => {
    const { geometry } = modelOf(name);
    const [at, tint, plate] = ["position", "tint", "plate"].map((one) =>
      geometry.getAttribute(one),
    ) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
    // That of soldiers is better looked after.
    const edge = name === "landing_pad" ? 0.1 : 0.01;
    let rims = 0;
    for (let i = 0; i < at.count; i++) {
      const inside = Math.min(
        plate.getZ(i) - Math.abs(at.getX(i) - plate.getX(i)),
        plate.getW(i) - Math.abs(at.getZ(i) - plate.getY(i)),
      );
      if (tint.getX(i) < 0.5) expect(inside).toBeGreaterThan(20);
      else expect(inside).toBeGreaterThan(-0.01);
      if (tint.getX(i) > 0.5 && inside < edge) rims++;
    }
    expect(rims).toBeGreaterThan(7);
  });

  test("only moves its machines while they run", () => {
    const model = modelOf(name);
    const stage = settled(model, 1);
    const later = { ...REST, seconds: 90 };
    expect(pose(model, stage, later)).toEqual(pose(model, stage));
    if (!model.parts.some(({ runs }) => runs)) return;
    const always = name === "headquarters" || name === "crusher";
    const busy = always ? { turned: 1.3 } : { worked: 2.1, lift: 0.5, facing: 1 };
    expect(pose(model, stage, { ...later, ...busy })).not.toEqual(pose(model, stage));
  });

  test("stands level, and no bump looks out of its floor", () => {
    const model = modelOf(name);
    const lie = model.lieOn((x, z) => 3 + 0.05 * x - 0.02 * z);
    expect([lie.x, lie.z]).toEqual([0, 0]);
    expect(lie.high).toBeGreaterThan(3 - 0.01);
    expect(lie.high).toBeLessThan(3.6);
  });
});

test("the tower of the headquarters falls over, and one can watch it", () => {
  const model = modelOf("headquarters");
  const life = new Life(model.plan, 3);
  life.settle({ grown: 1, health: 5, ruined: false });
  const heights: number[] = [];
  let seconds = 0;
  while (!life.still && seconds < 10) {
    life.advance({ grown: 1, health: 0, ruined: true }, 0.1);
    heights.push(top(points(model, life.stage)));
    seconds += 0.1;
  }
  expect(seconds).toBeGreaterThan(3);
  expect(seconds).toBeLessThan(6);
  expect(heights[4]).toBeGreaterThan(14);
  // It does not go up again, but for a jolt when it lands.
  const jolts = heights.map((height, i) => height - (heights[i - 1] ?? height));
  expect(Math.max(...jolts)).toBeLessThan(0.3);
});

test.each([...names, "roost"] as const)("dust rises where the %s hits the ground", (name) => {
  const model = modelOf(name);
  const life = new Life(model.plan, 3);
  life.settle({ grown: 1, health: 5, ruined: false });
  const heights: { ruined: number; high: number }[] = [];
  while (!life.still) {
    life.advance({ grown: 1, health: 0, ruined: true }, 0.05);
    heights.push({ ruined: life.stage.ruined, high: top(points(model, life.stage)) });
  }
  const last = heights.at(-1)?.high ?? 0;
  const down = heights.find(({ high }) => high < last + 0.8)?.ruined ?? 1;
  const lands = model.lands.map(({ ruined }) => ruined);
  expect(Math.max(...lands)).toBeGreaterThan(down - 0.06);
  expect(Math.max(...lands)).toBeLessThan(down + 0.06);
});

test.each(["shift_house", "hoist"] as const)(
  "the cage of the %s goes down out of sight",
  (name) => {
    const model = modelOf(name);
    const stage = settled(model, 1);
    const cage = model.parts.find(({ name }) => name === "cage")?.bone ?? -1;
    const heights = [1, 0.5, 0].map((lift) => {
      const bones = pose(model, stage, { ...REST, lift });
      return bones[cage * NUMBERS_PER_BONE + 7] ?? 0;
    });
    expect(heights[0]).toBeCloseTo(0);
    expect(heights[1]).toBeLessThan(-1.5);
    expect(heights[2]).toBeLessThan(-3);
  },
);

test("the house of the rivet tower turns with all that is on it, and the legs stay", () => {
  const model = modelOf("rivet_tower");
  const stage = settled(model, 1);
  const middle = (name: string, facing: number) => {
    const bones = pose(model, stage, { ...REST, facing });
    const bone = model.parts.find((part) => part.name === name)?.bone ?? -1;
    const of = model.geometry.getAttribute("boneIds");
    const box = new THREE.Box3();
    bent(model.geometry, bones).forEach(({ x, y, z }, i) => {
      if (of.getX(i) === bone) box.expandByPoint(new THREE.Vector3(x, y, z));
    });
    return box.getCenter(new THREE.Vector3());
  };
  // To the right of its front, which is where its barrels point then.
  expect(middle("barrel 1", 0).z).toBeLessThan(-2);
  expect(middle("barrel 1", Math.PI / 2).x).toBeGreaterThan(2);
  expect(middle("drum", Math.PI / 2).x).toBeGreaterThan(1);
  expect(middle("balcony", Math.PI / 2).x).toBeLessThan(-1);
  expect(middle("ladder", Math.PI / 2)).toEqual(middle("ladder", 0));
});

test("the ropes of the hoist reach its cage wherever that is", () => {
  const model = modelOf("hoist");
  const stage = settled(model, 1);
  const of = model.geometry.getAttribute("boneIds");
  for (const lift of [1, 0.6, 0]) {
    const all = bent(model.geometry, pose(model, stage, { ...REST, lift }));
    const ends = (name: string) => {
      const bone = model.parts.find((part) => part.name === name)?.bone;
      const own = all.filter((_, i) => of.getX(i) === bone).map(({ y }) => y);
      return [Math.min(...own), Math.max(...own)] as const;
    };
    const [[low, high], [, cage]] = [ends("cage ropes"), ends("cage")];
    expect(Math.abs(low - cage), `at ${lift}`).toBeLessThan(0.15);
    expect(high).toBeGreaterThan(5.5);
  }
});

describe("the roost", () => {
  const grows = (grown: number) => settled(modelOf("roost"), grown);

  test("stands on the ground that it blocks", async () => {
    const file = new URL("../../../data/structures.json", import.meta.url);
    const { width_cm, depth_cm } = JSON.parse(await readFile(file, "utf8")).roost;
    expect(DESIGNS.roost.footprint).toEqual([width_cm / 100, depth_cm / 100]);
    const all = points(modelOf("roost"), grows(1));
    for (const axis of ["x", "z"] as const) {
      expect(reach(all, axis)).toBeGreaterThan(3.5);
      expect(reach(all, axis)).toBeLessThan(5.1);
    }
    expect(top(all)).toBeGreaterThan(6);
    expect(top(all)).toBeLessThan(6.8);
  });

  test("costs no more than it may", () => {
    const { geometry, bones } = modelOf("roost");
    expect((geometry.getIndex()?.count ?? 0) / 3).toBeLessThan(6000);
    expect(bones).toBeLessThan(64);
  });

  test("grows out of the ground bit by bit, and nothing is there before", () => {
    const model = modelOf("roost");
    const bones = pose(model, grows(0));
    for (let bone = 0; bone < model.bones; bone++) {
      expect(sizeOf(bones, bone)).toBeLessThan(0.001);
    }
    const heights = [0.05, 0.2, 0.3, 0.4, 0.5].map((grown) => top(points(model, grows(grown))));
    expect(heights[0]).toBeLessThan(0.5);
    for (let i = 1; i < heights.length; i++) {
      expect(heights[i], `step ${i}`).toBeGreaterThan((heights[i - 1] ?? 0) + 0.2);
    }
    for (let grown = 0.05; grown <= 1; grown += 0.05) {
      expect(hanging(model, grows(grown)), `grown to ${grown}`).toEqual([]);
    }
  });

  test("lies as it was made once it is grown, but for a little swaying", () => {
    const model = modelOf("roost");
    const rest = model.geometry.getAttribute("position");
    for (const seconds of [0, 1.7, 40]) {
      bent(model.geometry, pose(model, grows(1), { ...REST, seconds })).forEach(
        ({ x, y, z }, i) => {
          const off = Math.hypot(x - rest.getX(i), y - rest.getY(i), z - rest.getZ(i));
          expect(off).toBeLessThan(0.25);
        },
      );
    }
  });

  test("loses its claws one by one, which come to lie below, and its flyers leave them", () => {
    const model = modelOf("roost");
    const of = model.geometry.getAttribute("boneIds");
    for (let arm = 0; arm < 6; arm++) {
      const stage = grows(1);
      const place = model.parts.findIndex(({ name }) => name === `claw ${arm}`);
      stage.down[place] = 1;
      const bones = pose(model, stage);
      const own = bent(model.geometry, bones).filter(
        (_, i) => of.getX(i) === model.parts[place]?.bone,
      );
      expect(top(own), `claw ${arm}`).toBeLessThan(1.6);
      expect(own.reduce((low, { y }) => Math.min(low, y), 99)).toBeGreaterThan(-0.6);
      expect(Math.max(reach(own, "x"), reach(own, "z"))).toBeLessThan(5.6);
      const flyers = model.parts.filter(({ along }) => along === place);
      expect(flyers.length).toBeGreaterThan(0);
      for (const { bone } of flyers) expect(sizeOf(bones, bone)).toBeLessThan(0.001);
      expect(hanging(model, stage)).toEqual([]);
    }
  });

  test("lies low when it is destroyed, and dark", () => {
    const model = modelOf("roost");
    const stage = settled(model, 1, 0, true);
    const all = points(model, stage);
    expect(top(all)).toBeLessThan(3.5);
    expect(Math.max(reach(all, "x"), reach(all, "z"))).toBeLessThan(7.5);
    expect(lights(model, pose(model, stage)).every((light) => light < 0.8)).toBe(true);
  });

  test("shows whose it is on its claws alone", () => {
    const { geometry, parts } = modelOf("roost");
    const [tint, of] = [geometry.getAttribute("tint"), geometry.getAttribute("boneIds")];
    const claws = new Set(parts.filter(({ name }) => name.startsWith("claw")).map((p) => p.bone));
    const painted = new Set<number>();
    for (let i = 0; i < tint.count; i++) {
      if (tint.getX(i) > 0.9) painted.add(of.getX(i));
      if (tint.getX(i) > 0) expect(claws.has(of.getX(i))).toBe(true);
    }
    expect(painted).toEqual(claws);
  });

  test("leans with the ground, and lifts earth around itself", () => {
    const model = modelOf("roost");
    const lie = model.lieOn((x, z) => 3 + 0.1 * x - 0.05 * z);
    expect(lie.x).toBeCloseTo(0.1);
    expect(lie.z).toBeCloseTo(-0.05);
    expect(model.earth).toBeDefined();
    expect(modelOf("hoist").earth).toBeUndefined();
  });
});
