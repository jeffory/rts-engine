import { describe, expect, test } from "vitest";
import type { Structure } from "./sim/structures.ts";
import type { Section, Trench } from "./sim/trenches.ts";
import { offerOf, worksites } from "./worksites.ts";

test("what grows by itself is only offered to be begun", () => {
  expect(offerOf("build", 0).words).toBe("Build 0%");
  expect(offerOf("grow", 0).words).toBe("Grow here");
  expect(offerOf("grow", 0, "A wreck is in the way").words).toBe(
    "Grow here. A wreck is in the way",
  );
});

const bunker = (more: Partial<Structure> = {}): Structure => ({
  id: 3,
  owner: 0,
  kind: 0,
  x: 50,
  z: 60,
  heading: 0,
  floor: 1,
  health: 45,
  finished: false,
  garrison: undefined,
  obstacle: undefined,
  holder: undefined,
  inside: 0,
  ...more,
});

test("whoever only watches sees what both sides build", () => {
  const both = [bunker(), bunker({ id: 4, owner: 1 })];
  const kinds = [{ height_cm: 200, grows: false }];
  expect(worksites(both, kinds, [], 0).map(({ key }) => key)).toEqual(["structure 3"]);
  expect(worksites(both, kinds, [], undefined).map(({ key }) => key)).toEqual([
    "structure 3",
    "structure 4",
  ]);
});

const section = (x: number, state: Section["state"] = "open"): Section => {
  const left = state === "open" ? 1.6 : 0;
  return { x, z: 20, heading: Math.PI / 2, state, left, obstacle: undefined };
};
const enemy = { why: "enemy", kind: 1 } as const;
const leaving = { why: "leaves", kind: 1 } as const;
const trench = (more: Partial<Trench> = {}): Trench => ({
  id: 7,
  owner: 0,
  finished: false,
  wall: false,
  wire: false,
  mines: false,
  percent: 30,
  sections: [section(10), section(11), section(12), section(13), section(14)],
  ...more,
});

describe("work that is not finished", () => {
  test("is shown over the middle of a bunker, as high as it will be", () => {
    expect(worksites([bunker()], [{ height_cm: 210 }], [], 0)).toEqual([
      { key: "structure 3", work: "build", percent: 45, x: 50, z: 60, up: 2.1, held: false },
    ]);
  });

  test("is shown over the middle of a trench", () => {
    const nest = { height_cm: 320, grows: true };
    expect(worksites([bunker()], [nest], [], 0)[0]?.work).toBe("grow");
    expect(worksites([], [], [trench()], 0)).toEqual([
      { key: "trench 7", work: "dig", percent: 30, x: 12, z: 20, up: 0, held: false },
    ]);
  });

  test("is laid, not dug, if it is a low wall or wire", () => {
    expect(worksites([], [], [trench({ wall: true })], 0)[0]?.work).toBe("lay");
    expect(worksites([], [], [trench({ wire: true })], 0)[0]?.work).toBe("lay");
    expect(offerOf("lay", 0)).toEqual({ picture: "spade", words: "Lay 0%" });
  });

  test("is not shown where nothing can be dug", () => {
    const sections = [section(10), section(11, "done"), section(12, "blocked"), section(13)];
    const [site] = worksites([], [], [trench({ sections: [...sections, section(14)] })], 0);
    expect(site?.x).not.toBe(12);
  });

  test("is held up only by those who will not leave", () => {
    const held = (structure: Partial<Structure>) =>
      worksites([bunker(structure)], [], [], 0)[0]?.held;
    expect(held({ obstacle: leaving })).toBe(false);
    expect(held({ obstacle: enemy })).toBe(true);
  });

  test("goes on along a trench as long as there is any part to dig", () => {
    const blocked = { ...section(10), obstacle: enemy };
    const held = (...sections: Section[]) => worksites([], [], [trench({ sections })], 0)[0]?.held;
    expect(held(blocked, section(11))).toBe(false);
    expect(held(blocked, section(11, "done"))).toBe(true);
    expect(held({ ...blocked, obstacle: leaving })).toBe(false);
  });

  test("leaves out what is finished and what others build", () => {
    const structures = [bunker({ finished: true }), bunker({ owner: 1 })];
    expect(worksites(structures, [{ height_cm: 210 }], [trench({ owner: 1 })], 0)).toEqual([]);
  });
});

test("the offer beside the mouse tells mending a trench from digging one", () => {
  expect(offerOf("dig", 30)).toEqual({ picture: "spade", words: "Dig 30%" });
  expect(offerOf("mend", 97)).toEqual({ picture: "spade", words: "Repair 97%" });
});
