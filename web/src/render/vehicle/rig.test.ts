import { describe, expect, test } from "vitest";
import { bonesOf, loadGeometry } from "../testing.ts";
import { GUN, giveParts, HULL, TURRET } from "./rig.ts";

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

const { rig, points, faces, of } = await parts("heavy_vehicle");

describe("the parts of the tank", () => {
  if (!rig) throw new Error("it has no turret");

  test("are a hull, a turret on top of it, and a gun that sticks out ahead", () => {
    const [low, high] = [Math.min, Math.max];
    expect(of(HULL).length + of(TURRET).length + of(GUN).length).toBe(points.length);
    expect(low(...of(TURRET).map((p) => p.y))).toBeGreaterThan(1.9);
    expect(low(...of(GUN).map((p) => p.z))).toBeLessThan(low(...of(TURRET).map((p) => p.z)) - 1);
    // Nothing of the hull is as high as the turret's middle, or would be hit by it.
    expect(high(...of(HULL).map((p) => p.y))).toBeLessThan(rig.muzzle[1]);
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
      return (Math.min(...all) + Math.max(...all)) / 2;
    };
    expect(middle("x")).toBeCloseTo(rig.ring[0], 1);
    expect(middle("z")).toBeCloseTo(rig.ring[2], 1);
  });

  test("have the muzzle at the front end of the gun", () => {
    const end = of(GUN).filter((p) => p.z < rig.muzzle[2] + 0.05);
    expect(end.length).toBeGreaterThan(3);
    for (const { x, y } of end) {
      expect(Math.hypot(x - rig.muzzle[0], y - rig.muzzle[1])).toBeLessThan(0.15);
    }
  });
});

const car = await parts("light_vehicle");

describe("the gun of the light vehicle", () => {
  const { rig, points, faces, of } = car;
  if (!rig) throw new Error("it has no gun");
  const barrel = of(GUN).filter((p) => p.z < -0.6);

  test("comes off the roof with its mount, and nothing else does", () => {
    expect(of(TURRET)).toEqual([]);
    const triangles = faces.filter((i) => points[i]?.bone === GUN).length / 3;
    expect(triangles).toBe(601);
    for (const { x, y, z } of of(GUN)) {
      expect(y).toBeGreaterThan(2.4);
      expect(Math.abs(x - rig.ring[0])).toBeLessThan(0.6);
      expect(z).toBeLessThan(0.95);
    }
  });

  test("shares no point with the hull, so nothing is torn when it turns", () => {
    for (let t = 0; t < faces.length; t += 3) {
      const joined = new Set(faces.slice(t, t + 3).map((i) => points[i]?.bone));
      expect(joined.size, `triangle ${t / 3}`).toBe(1);
    }
  });

  test("passes over everything on the roof", () => {
    const roof = Math.max(...of(HULL).map((p) => p.y));
    expect(Math.min(...barrel.map((p) => p.y))).toBeGreaterThan(roof);
  });

  test("has the muzzle at its front end", () => {
    const end = barrel.filter((p) => p.z < rig.muzzle[2] + 0.05);
    expect(end.length).toBeGreaterThan(3);
    for (const { x, y } of end) {
      expect(Math.hypot(x - rig.muzzle[0], y - rig.muzzle[1])).toBeLessThan(0.15);
    }
  });
});

test("a model that nobody measured is all hull", async () => {
  const other = await parts("creature");
  expect(other.rig).toBeUndefined();
  expect(other.of(HULL).length).toBe(other.points.length);
});
