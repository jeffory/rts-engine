import { describe, expect, test } from "vitest";
import type { Deed } from "./deeds.ts";
import { fireSign, guardSign, signOf, throwSign } from "./signs.ts";
import type { Firing, Verdict } from "./sim/firing.ts";
import type { Chance, Harm } from "./sim/outlook.ts";
import type { ThrowPlan } from "./sim/throws.ts";
import type { Trench } from "./sim/trenches.ts";

const at = { x: 1, z: 2 };
const units = [1];
const structure = {} as Extract<Deed, { does: "enter" }>["structure"];
const attack: Deed = { does: "attack", units, target: 9 };
const against = (harm: Harm, about?: Chance["catch"], charge?: Chance["charge"]) =>
  signOf(attack, { harm, catch: about, charge }, true);

describe("the sign beside the mouse", () => {
  test("has another picture for everything that a click does", () => {
    const deeds: Deed[] = [
      { does: "move", units, at },
      { does: "attack-move", units, at },
      { does: "enter", units, structure },
      attack,
      { does: "patrol", units, at },
      { does: "guard", units, target: 3 },
    ];
    const signs = deeds.map((deed) => signOf(deed, undefined, true));
    const all = ["move", "attack-move", "enter", "attack", "patrol", "guard"];
    expect(signs.map(({ says }) => says)).toEqual(all);
    const nowhere = signOf({ does: "move", units, at }, undefined, false);
    expect(nowhere).toMatchObject({ says: "no-way", words: "No way there" });
    const pictures = [...signs, nowhere].map(({ picture }) => picture);
    expect(new Set(pictures).size).toBe(7);
  });

  test("says whom a click would guard, and what to do where it guards nobody", () => {
    const kinds = [{ name: "rifle_squad" }, { name: "heavy_vehicle" }];
    const guard: Deed = { does: "guard", units, target: 3 };
    expect(guardSign(guard, 1, kinds, true)).toMatchObject({ says: "guard", words: "Tank" });
    expect(guardSign(guard, 1, kinds, false)).toMatchObject({ says: "no-way" });
    const nobody = guardSign(undefined, undefined, kinds, true);
    expect(nobody).toMatchObject({ says: "no-way", words: "Click on another unit of yours" });
  });

  test("says so if nobody can do anything to a building", () => {
    const go: Deed = { does: "attack-move", units, at };
    expect(signOf(go, undefined, true).words).toBe("");
    const sign = signOf({ ...go, inVain: true }, undefined, true);
    expect(sign).toMatchObject({ says: "attack-move", words: "No effect on its walls" });
  });

  test("says which way a tunnel takes them, even where no way leads above it", () => {
    const pass = { does: "pass", units, structure } as const;
    const sign = (into: boolean) => signOf({ ...pass, into }, undefined, false);
    expect(sign(false)).toMatchObject({ says: "pass", words: "Through the tunnel to here" });
    expect(sign(true).words).toBe("Down here, and out at the newest mouth");
    const alone = signOf({ does: "move", units, at, leadsNowhere: true }, undefined, true);
    expect(alone.words).toBe("It takes a second mouth to go through");
  });

  test("warns of a building that shoots", () => {
    const raze: Deed = { does: "raze", units, structure };
    expect(signOf(raze, undefined, true).words).toBe("Tear it down");
    expect(signOf(raze, undefined, true, 60).words).toBe("Tear it down. It shoots up to 60 m");
    expect(signOf(attack, undefined, true, 60).words).toBe("");
  });

  test("says that there is no way to anything but an enemy", () => {
    expect(signOf({ does: "enter", units, structure }, undefined, false).says).toBe("no-way");
    expect(signOf({ does: "dig", units, trench: {} as Trench }, undefined, false).says).toBe(
      "no-way",
    );
    const vehicle = { unit: 3, percent: 40 };
    expect(signOf({ does: "fix", units, vehicle }, undefined, false).says).toBe("no-way");
    // Weapons reach over what nobody can cross.
    expect(signOf(attack, undefined, false).says).toBe("attack");
  });

  test("shows how well they can hurt an enemy in pictures of different shapes", () => {
    const signs = (["nothing", "little", "well"] as const).map((harm) => against(harm));
    expect(new Set(signs.map(({ effect }) => effect)).size).toBe(3);
    expect(signs.map(({ harm }) => harm)).toEqual(["nothing", "little", "well"]);
    expect(signs.map(({ words }) => words)).toEqual(["No effect", "Little effect", ""]);
  });

  test("says what it takes, or that they would not go there", () => {
    expect(against("well", "walls").words).toBe("Only up close");
    expect(against("little", "walls").words).toBe("Only up close");
    expect(against("nothing", "elsewhere").words).toBe("Not from where they are");
  });

  test("says of a trench whether the attack will end in a charge", () => {
    expect(against("well", undefined, "now").words).toBe("Will charge");
    expect(against("little", undefined, "weak").words).toBe("Too few to charge");
    // Whoever cannot hurt them has nothing to gain there.
    expect(against("nothing", undefined, "weak").words).toBe("No effect");
    expect(against("nothing", "elsewhere", "weak").words).toBe("Not from where they are");
  });

  test("claims nothing before it is known", () => {
    const sign = signOf(attack, undefined, true);
    expect([sign.effect, sign.harm, sign.words]).toEqual([undefined, undefined, ""]);
  });
});

describe("the sign for a place to fire at", () => {
  const KINDS = [{ name: "rifle_squad" }, { name: "heavy_vehicle" }];
  const firing = (verdict: Verdict, more: Partial<Firing> = {}): Firing => ({
    unit: 1,
    verdict,
    whom: undefined,
    queued: false,
    from: at,
    at,
    spread: 2,
    danger: 6,
    walls: undefined,
    ...more,
  });
  const says = (...firings: Firing[]) => fireSign(firings, KINDS);

  test("needs no words where the shells land, or before that is known", () => {
    for (const sign of [says(), says(firing("fires"))]) {
      expect(sign).toMatchObject({ says: "fire-at", words: "" });
    }
  });

  test("says before the click why nobody can", () => {
    expect(says(firing("too-close"))).toMatchObject({ says: "no-way", words: "Too close" });
    expect(says(firing("too-far"))).toMatchObject({ says: "no-way", words: "Too far" });
    expect(says(firing("blocked"))).toMatchObject({ says: "no-way", words: "No clear shot" });
  });

  test("says whom of their own side it would hit", () => {
    const sign = says(firing("own-side", { whom: 1 }), firing("fires"));
    expect(sign).toMatchObject({ says: "hold-fire", words: "Tank in danger" });
  });

  test("says how many can, if not all of them", () => {
    const sign = says(firing("too-far"), firing("fires"), firing("fires"));
    expect(sign).toMatchObject({ says: "fire-at", words: "Only 2 of 3" });
    expect(says(firing("short"), firing("too-far")).words).toBe("Something in the way");
  });

  test("shows what the shells do to walls, as it does for an enemy", () => {
    const on = (walls: Harm) => says(firing("fires", { walls }));
    expect(on("nothing")).toMatchObject({ harm: "nothing", words: "No effect" });
    expect(on("well")).toMatchObject({ harm: "well", words: "" });
    // The best of them counts.
    const both = says(firing("fires", { walls: "nothing" }), firing("fires", { walls: "well" }));
    expect(both.harm).toBe("well");
  });
});

describe("the sign for something that is thrown", () => {
  const plan = (more: Partial<ThrowPlan> = {}): ThrowPlan => ({
    ...{ unit: 1, ready: "ready", waits: 0, from: { x: 0, z: 0 }, reach: 25, places: [] },
    ...more,
  });

  test("tells smoke from a grenade, and only smoke is turned", () => {
    expect(throwSign("smoke", plan(), false)).toMatchObject({ says: "smoke", picture: "cloud" });
    expect(throwSign("smoke", plan(), false).words).toBe("Drag to turn");
    expect(throwSign("smoke", plan(), true).words).toBe("Let go");
    expect(throwSign("grenade", plan(), false)).toEqual({
      ...{ says: "grenade", picture: "grenade", words: "" },
    });
  });

  test("says before the click why nobody throws it", () => {
    const why = (more: Partial<ThrowPlan>) => throwSign("grenade", plan(more), false);
    expect(why({ ready: "waits", waits: 38.2 })).toMatchObject({ says: "no-way" });
    expect(why({ ready: "waits", waits: 38.2 }).words).toBe("Ready in 39 s");
    expect(why({ ready: "too-far" }).words).toBe("Too far away");
    expect(why({ ready: "own-side" }).words).toBe("Our own people are too close");
    expect(why({ ready: "walls" }).words).toBe("Only through a slit, from close by");
  });
});
