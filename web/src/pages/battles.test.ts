import { describe, expect, test } from "vitest";
import { scenarioNames, scenarioText } from "../content.ts";
import { BATTLES, briefOn, called, NAMES } from "./battles.ts";

describe("the battles on the start screen", () => {
  test("are those that are meant to be played, and all exist", () => {
    const files = BATTLES.map(({ file }) => file);
    expect(files).toEqual([
      "hold-the-gap",
      "take-the-gap",
      "match-swarm",
      "match-regulars",
      "sandbox",
    ]);
    expect(scenarioNames()).toEqual(expect.arrayContaining(files));
  });

  test("are one of a name, and a side is chosen within it", () => {
    const sides = NAMES.map((offers) => offers.map(({ as }) => as));
    expect(sides).toEqual([[undefined], [undefined], ["Regulars", "Swarm"], [undefined]]);
    expect(NAMES.flat()).toEqual(BATTLES);
    const names = NAMES.map((offers) => new Set(offers.map(({ name }) => name)));
    expect(names.map(({ size }) => size)).toEqual([1, 1, 1, 1]);
  });

  test("of both sides are the same field, and the player is in the south of it", async () => {
    const text = await Promise.all(
      ["match-swarm", "match-regulars"].map((name) => scenarioText(name)),
    );
    const [first, second] = text.map((json) => JSON.parse(json));
    expect(second.map).toEqual(first.map);
    expect(second.skirmish.points).toEqual(first.skirmish.points);
    const at = (scenario: typeof first) =>
      scenario.skirmish.sides.map(({ player, base_cm }: { player: number; base_cm: number[] }) => [
        player,
        ...base_cm,
      ]);
    expect(at(second)).toEqual(at(first));
    const who = (scenario: typeof first) =>
      scenario.skirmish.sides.map(({ side, computer }: { side: string; computer?: true }) => [
        side,
        computer ?? false,
      ]);
    expect(who(first)).toEqual([
      ["regulars", false],
      ["swarm", true],
    ]);
    expect(who(second)).toEqual([
      ["swarm", false],
      ["regulars", true],
    ]);
  });

  test("say what comes, as the scenario has it", async () => {
    const [gap, take, match, other, sandbox] = await Promise.all(BATTLES.map(briefOn));
    expect(gap?.about).toContain("Hold the post");
    expect(gap?.facts).toBe("8 waves in 10 minutes. The first comes after 100 seconds");
    expect(take?.about).toContain("Take the post");
    expect(take?.facts).toBe("4 units on your side");
    expect(match?.about).toContain("tear down the hive");
    expect(match?.facts).toMatch(/^7 points to take/);
    expect(other?.about).toContain("tear down the command post");
    expect(other?.facts).toBe(match?.facts);
    expect(sandbox?.about).toContain("Nothing to hold");
    expect(sandbox?.facts).toBe("8 units on your side");
  });

  test("have a name, and so does any other scenario", () => {
    expect(called("hold-the-gap")).toBe("Hold the gap");
    expect(called("match-regulars")).toBe("Skirmish");
    expect(called("bunker-stormed")).toBe("Bunker stormed");
  });
});
