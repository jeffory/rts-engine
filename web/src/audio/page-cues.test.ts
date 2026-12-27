import { describe, expect, test } from "vitest";
import { PageCues } from "./page-cues.ts";

function listener() {
  const said: string[] = [];
  return { said, cues: new PageCues((sound) => said.push(sound)) };
}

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
    cues.ordered({ lay_wall: { units: [1], line_cm: [] } });
    cues.ordered({ lay_wire: { units: [1], line_cm: [] } });
    cues.ordered({ lay_mines: { units: [1], line_cm: [] } });
    expect(said).toEqual(["ui-order", ...Array(5).fill("ui-placed")]);
  });
});
