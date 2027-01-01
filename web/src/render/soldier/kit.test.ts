import { describe, expect, test } from "vitest";
import { loadShapes } from "../testing.ts";
import { withKit, wornBy } from "./kit.ts";
import { giveJoints } from "./rig.ts";

const SQUAD = Array.from({ length: 8 }, (_, id) => id);

describe("the kit of the riflemen", () => {
  test("is different for everybody in a squad", () => {
    expect(new Set(SQUAD.map(wornBy)).size).toBe(SQUAD.length);
  });

  test("stays the same for the same soldier", () => {
    expect(wornBy(21)).toBe(wornBy(21));
    expect(wornBy(21)).toBe(wornBy(21 + SQUAD.length));
  });

  test("adds pieces that each hang on one bone, and leaves the model as it is", async () => {
    const [geometry] = (await loadShapes("rifleman")).values();
    if (!geometry) throw new Error("the rifleman has no mesh");
    giveJoints("rifleman", geometry);
    const { count } = geometry.getAttribute("position");
    const all = withKit(geometry);
    const [kit, shares] = [all.getAttribute("kit"), all.getAttribute("boneShares")];
    expect(kit.count).toBeGreaterThan(count);
    let worn = 0;
    for (let i = 0; i < kit.count; i++) {
      if (i < count) expect(kit.getX(i)).toBe(0);
      else {
        expect(shares.getX(i)).toBe(1);
        worn |= kit.getX(i);
      }
    }
    // Everything that somebody is meant to wear is there.
    expect(SQUAD.reduce((sum, id) => sum | wornBy(id), 0)).toBe(worn);
  });
});
