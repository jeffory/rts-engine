import { describe, expect, test } from "vitest";
import type { Held } from "./render/structure-view.ts";
import type { Section, Trench } from "./sim/trenches.ts";
import { worksites } from "./worksites.ts";

const bunker = (more: Partial<Held> = {}): Held => ({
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
  holder: undefined,
  inside: 0,
  ...more,
});

const section = (x: number, state: Section["state"] = "open"): Section => {
  return { x, z: 20, heading: Math.PI / 2, state, left: state === "open" ? 1.6 : 0 };
};
const trench = (more: Partial<Trench> = {}): Trench => ({
  id: 7,
  owner: 0,
  percent: 30,
  sections: [section(10), section(11), section(12), section(13), section(14)],
  ...more,
});

describe("work that is not finished", () => {
  test("is shown over the middle of a bunker, as high as it will be", () => {
    expect(worksites([bunker()], [{ height_cm: 210 }], [], 0)).toEqual([
      { key: "structure 3", work: "build", percent: 45, x: 50, z: 60, up: 2.1 },
    ]);
  });

  test("is shown over the middle of a trench", () => {
    expect(worksites([], [], [trench()], 0)).toEqual([
      { key: "trench 7", work: "dig", percent: 30, x: 12, z: 20, up: 0 },
    ]);
  });

  test("is not shown where nothing can be dug", () => {
    const sections = [section(10), section(11, "done"), section(12, "blocked"), section(13)];
    const [site] = worksites([], [], [trench({ sections: [...sections, section(14)] })], 0);
    expect(site?.x).not.toBe(12);
  });

  test("leaves out what is finished and what others build", () => {
    const structures = [bunker({ finished: true }), bunker({ owner: 1 })];
    expect(worksites(structures, [{ height_cm: 210 }], [trench({ owner: 1 })], 0)).toEqual([]);
  });
});
