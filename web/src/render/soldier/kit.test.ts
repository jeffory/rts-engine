import { describe, expect, test } from "vitest";
import { loadShapes } from "../testing.ts";
import { depthOf, type Kit, LOADED, withKit, withPlanks, withRocket, wornBy } from "./kit.ts";
import { giveJoints, WEAPON } from "./rig.ts";

const SQUAD = Array.from({ length: 8 }, (_, id) => id);
const all = (kit: Kit) => SQUAD.map((id) => wornBy(id, kit));

async function shape(model: string) {
  const [geometry] = (await loadShapes(model)).values();
  if (!geometry) throw new Error(`the ${model} has no mesh`);
  giveJoints(model, geometry);
  return geometry;
}

describe("the kit of the riflemen", () => {
  test("is different for everybody in a squad", () => {
    expect(new Set(all("squad")).size).toBe(SQUAD.length);
  });

  test("stays the same for the same soldier", () => {
    expect(wornBy(21, "squad")).toBe(wornBy(21, "squad"));
    expect(wornBy(21, "squad")).toBe(wornBy(21 + SQUAD.length, "squad"));
  });

  test("adds pieces that each hang on one bone, and leaves the model as it is", async () => {
    const geometry = await shape("rifleman");
    const { count } = geometry.getAttribute("position");
    const dressed = withKit(geometry);
    const [kit, shares] = [dressed.getAttribute("kit"), dressed.getAttribute("boneShares")];
    expect(kit.count).toBeGreaterThan(count);
    let worn = 0;
    for (let i = 0; i < kit.count; i++) {
      if (i < count) expect(kit.getX(i)).toBe(0);
      else {
        expect(shares.getX(i)).toBe(1);
        worn |= kit.getX(i);
      }
    }
    // Everything that somebody is meant to wear is there. The rocket is part of the launcher.
    const wanted = [...all("squad"), ...all("rockets"), ...all("launcher")];
    expect(wanted.reduce((sum, wears) => sum | wears, 0)).toBe(worn | LOADED);
  });

  test("reaches as far back as it says", async () => {
    const geometry = await shape("rifleman");
    const { count } = geometry.getAttribute("position");
    const dressed = withKit(geometry);
    const [at, kit] = [dressed.getAttribute("position"), dressed.getAttribute("kit")];
    const reach = (wears: number) => {
      let back = 0;
      for (let i = 0; i < kit.count; i++) {
        if (i < count || wears & kit.getX(i)) back = Math.max(back, at.getZ(i));
      }
      return back;
    };
    for (const wears of [...all("squad"), ...all("rockets"), ...all("launcher")]) {
      expect(reach(wears) - reach(0), `set ${wears}`).toBeLessThan(depthOf(wears) + 0.06);
    }
  });
});

describe("the rocket in the launcher", () => {
  test("is a piece of its own, and all that sticks out of the tube", async () => {
    const geometry = await shape("launcher");
    const { count } = geometry.getAttribute("position");
    const dressed = withRocket(geometry);
    const [at, kit, bones] = [
      dressed.getAttribute("position"),
      dressed.getAttribute("kit"),
      dressed.getAttribute("boneIds"),
    ];
    const rocket = Array.from({ length: count }, (_, i) => i).filter((i) => kit.getX(i) === LOADED);
    expect(rocket.length).toBeGreaterThan(50);
    for (const i of rocket) expect(bones.getX(i)).toBe(WEAPON);
    const ahead = Array.from({ length: count }, (_, i) => i).filter((i) => at.getZ(i) < -2.1);
    for (const i of ahead) expect(kit.getX(i)).toBe(LOADED);
    // A triangle is there or not, but never half of it.
    const faces = Array.from(dressed.getIndex()?.array ?? []);
    for (let t = 0; t < faces.length; t += 3) {
      expect(new Set(faces.slice(t, t + 3).map((i) => kit.getX(i))).size).toBe(1);
    }
  });
});

describe("the planks of the engineers", () => {
  test("are three, and not everybody has all of them", async () => {
    const kit = withPlanks(await shape("engineer")).getAttribute("kit");
    const planks = new Set(Array.from({ length: kit.count }, (_, i) => kit.getX(i)));
    expect([...planks].sort()).toEqual([0, 1, 2, 4]);
    expect(new Set(all("planks")).size).toBe(4);
  });
});
