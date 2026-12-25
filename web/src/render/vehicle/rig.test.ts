import { describe, expect, test } from "vitest";
import { bonesOf, loadGeometry } from "../testing.ts";
import { bonesIn, GUN, giveParts, HULL, TURRET, WHEELS } from "./rig.ts";

async function parts(model: string) {
  const geometry = await loadGeometry(model);
  const rig = giveParts(model, geometry);
  const at = geometry.getAttribute("position");
  const points = bonesOf(geometry, 0.5).map(([bone = -1], i) => {
    return { bone, x: at.getX(i), y: at.getY(i), z: at.getZ(i) };
  });
  const faces = Array.from(geometry.getIndex()?.array ?? []);
  return { rig, points, faces, of: (bone: number) => points.filter((p) => p.bone === bone) };
}

const [low, high] = [Math.min, Math.max];
const MODELS = {
  light_vehicle: await parts("light_vehicle"),
  heavy_vehicle: await parts("heavy_vehicle"),
};

describe.each(Object.entries(MODELS))("the parts of the %s", (_, { rig, points, faces, of }) => {
  if (!rig) throw new Error("it has no turret");

  test("are a hull, a turret on top of it, and a gun that sticks out ahead", () => {
    for (const bone of [HULL, TURRET, GUN]) expect(of(bone).length).toBeGreaterThan(50);
    expect(low(...of(TURRET).map((p) => p.y))).toBeGreaterThan(rig.ring[1] - 0.05);
    expect(low(...of(GUN).map((p) => p.z))).toBeLessThan(low(...of(TURRET).map((p) => p.z)) - 0.8);
    for (const { bone } of points) expect(bone).toBeLessThan(bonesIn(rig));
  });

  test("share no triangle, so none is torn when the turret turns", () => {
    for (let t = 0; t < faces.length; t += 3) {
      const joined = new Set(faces.slice(t, t + 3).map((i) => points[i]?.bone));
      expect(joined.size, `triangle ${t / 3}`).toBe(1);
    }
  });

  test("have the ring in the middle of the turret's floor", () => {
    const floor = of(TURRET).filter((p) => p.y < rig.ring[1] + 0.05);
    const middle = (axis: "x" | "z") => {
      const all = floor.map((p) => p[axis]);
      return (low(...all) + high(...all)) / 2;
    };
    expect(Math.abs(middle("x") - rig.ring[0])).toBeLessThan(0.05);
    expect(Math.abs(middle("z") - rig.ring[2])).toBeLessThan(0.05);
  });

  test("have the muzzle at the front end of the gun", () => {
    const end = of(GUN).filter((p) => p.z < rig.muzzle[2] + 0.05);
    expect(end.length).toBeGreaterThan(3);
    for (const { x, y } of end) {
      expect(Math.hypot(x - rig.muzzle[0], y - rig.muzzle[1])).toBeLessThan(0.15);
    }
  });

  test("let the gun pass over everything on the hull", () => {
    const far = of(GUN).filter((p) => p.z < rig.ring[2] - 1);
    expect(low(...far.map((p) => p.y))).toBeGreaterThan(high(...of(HULL).map((p) => p.y)) - 0.02);
  });
});

test("the light vehicle has four round wheels that stand on the ground", () => {
  const { rig, of } = MODELS.light_vehicle;
  expect(rig?.wheels.length).toBe(4);
  rig?.wheels.forEach(({ middle: [x, y, z], radius, steers }, i) => {
    const tyre = of(WHEELS + i);
    expect(tyre.length).toBeGreaterThan(100);
    expect(low(...tyre.map((p) => p.y))).toBeCloseTo(0, 1);
    const reach = high(...tyre.map((p) => Math.hypot(p.y - y, p.z - z)));
    expect(Math.abs(reach - radius)).toBeLessThan(0.03);
    // The middle is between both sides of the tyre, and the front ones steer.
    expect(low(...tyre.map((p) => p.x))).toBeLessThan(x - 0.15);
    expect(high(...tyre.map((p) => p.x))).toBeGreaterThan(x + 0.15);
    expect(steers).toBe(z < 0);
  });
});

test("a model that nobody measured is all hull", async () => {
  const other = await parts("creature");
  expect(other.rig).toBeUndefined();
  expect(other.of(HULL).length).toBe(other.points.length);
});
