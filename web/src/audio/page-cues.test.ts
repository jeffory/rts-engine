import { describe, expect, test } from "vitest";
import { PageCues } from "./page-cues.ts";

function listener() {
  const said: string[] = [];
  return { said, cues: new PageCues(0, (sound) => said.push(sound)) };
}
const plan = (id: number) => ({ id });
const bunker = (id: number, finished: boolean, owner = 0) => ({ id, finished, owner });

describe("PageCues", () => {
  test("selecting is heard, dropping and dying are not", () => {
    const { cues, said } = listener();
    cues.selected([1, 2]);
    expect(said).toEqual(["ui-select"]);
    cues.selected([1]);
    cues.selected([]);
    expect(said).toEqual(["ui-select"]);
    cues.selected([1]);
    expect(said).toEqual(["ui-select", "ui-select"]);
  });

  test("orders are heard, and plans for the ground sound different", () => {
    const { cues, said } = listener();
    cues.ordered({ move: { units: [1], to_cm: [0, 0] } });
    cues.ordered({ dig: { units: [1], line_cm: [] } });
    cues.ordered({ build: { units: [1], kind: "bunker", at_cm: [0, 0], towards_cm: [0, 0] } });
    expect(said).toEqual(["ui-order", "ui-placed", "ui-placed"]);
  });

  test("a trench that is dug is heard, one that is given up is not", () => {
    const { cues, said } = listener();
    cues.trenches([plan(1), plan(2)]);
    cues.trenches([plan(2)]);
    expect(said).toEqual(["ui-finished"]);
    cues.ordered({ abandon_trench: { trench: 2 } });
    said.length = 0;
    cues.trenches([]);
    expect(said).toEqual([]);
  });

  test("a bunker of ours that is finished is heard once", () => {
    const { cues, said } = listener();
    cues.structures([bunker(1, false), bunker(2, true), bunker(3, false, 1)]);
    expect(said).toEqual([]);
    cues.structures([bunker(1, true), bunker(2, true), bunker(3, true, 1)]);
    cues.structures([bunker(1, true), bunker(2, true), bunker(3, true, 1)]);
    expect(said).toEqual(["ui-finished"]);
  });

  test("a new battle finishes nothing", () => {
    const { cues, said } = listener();
    cues.trenches([plan(1)]);
    cues.structures([bunker(1, false)]);
    cues.clear();
    cues.trenches([]);
    cues.structures([bunker(1, true)]);
    expect(said).toEqual([]);
  });
});
