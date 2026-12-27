import { describe, expect, test } from "vitest";
import { scenarioNames } from "../content.ts";
import { BATTLES, briefOn, called } from "./battles.ts";

describe("the battles on the start screen", () => {
  test("are those that are meant to be played, and all exist", () => {
    const files = BATTLES.map(({ file }) => file);
    expect(files).toEqual(["hold-the-gap", "take-the-gap", "match-swarm", "sandbox"]);
    expect(scenarioNames()).toEqual(expect.arrayContaining(files));
  });

  test("say what comes, as the scenario has it", async () => {
    const [gap, take, match, sandbox] = await Promise.all(BATTLES.map(briefOn));
    expect(gap?.about).toContain("Hold the post");
    expect(gap?.facts).toBe("8 waves in 10 minutes. The first comes after 100 seconds");
    expect(take?.about).toContain("Take the post");
    expect(take?.facts).toBe("4 units on your side");
    expect(match?.about).toContain("tear down the hive");
    expect(match?.facts).toMatch(/^7 points to take/);
    expect(sandbox?.about).toContain("Nothing to hold");
    expect(sandbox?.facts).toBe("8 units on your side");
  });

  test("have a name, and so does any other scenario", () => {
    expect(called("hold-the-gap")).toBe("Hold the gap");
    expect(called("bunker-stormed")).toBe("Bunker stormed");
  });
});
