import { describe, expect, test } from "vitest";
import type { Deed } from "./deeds.ts";
import { signOf } from "./signs.ts";
import type { Chance, Harm } from "./sim/outlook.ts";
import type { Trench } from "./sim/trenches.ts";

const at = { x: 1, z: 2 };
const units = [1];
const structure = {} as Extract<Deed, { does: "enter" }>["structure"];
const attack: Deed = { does: "attack", units, target: 9 };
const against = (harm: Harm, about?: Chance["catch"]) =>
  signOf(attack, { harm, catch: about }, true);

describe("the sign beside the mouse", () => {
  test("has another picture for everything that a click does", () => {
    const deeds: Deed[] = [
      { does: "move", units, at },
      { does: "attack-move", units, at },
      { does: "enter", units, structure },
      attack,
    ];
    const signs = deeds.map((deed) => signOf(deed, undefined, true));
    expect(signs.map(({ says }) => says)).toEqual(["move", "attack-move", "enter", "attack"]);
    const nowhere = signOf({ does: "move", units, at }, undefined, false);
    expect(nowhere).toMatchObject({ says: "no-way", words: "No way there" });
    const pictures = [...signs, nowhere].map(({ picture }) => picture);
    expect(new Set(pictures).size).toBe(5);
  });

  test("says that there is no way to anything but an enemy", () => {
    expect(signOf({ does: "enter", units, structure }, undefined, false).says).toBe("no-way");
    expect(signOf({ does: "dig", units, trench: {} as Trench }, undefined, false).says).toBe(
      "no-way",
    );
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

  test("claims nothing before it is known", () => {
    const sign = signOf(attack, undefined, true);
    expect([sign.effect, sign.harm, sign.words]).toEqual([undefined, undefined, ""]);
  });
});
