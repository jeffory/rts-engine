import { describe, expect, test } from "vitest";
import { SIDES, scenarioText } from "../content.ts";
import { partsOf } from "./between.ts";

const load = async (name: string) => JSON.parse(await scenarioText(name));

describe("a match between sides that its name tells", () => {
  test("is the same match, with others in it", async () => {
    const [file, other] = [await load("match-swarm"), await load("match-swarm:guild,regulars")];
    expect(other.name).toBe("match-swarm:guild,regulars");
    expect(other.map).toEqual(file.map);
    expect(other.skirmish.points).toEqual(file.skirmish.points);
    const [ours, theirs] = file.skirmish.sides;
    expect(other.skirmish.sides).toEqual([
      { ...ours, side: "guild" },
      { ...theirs, side: "regulars" },
    ]);
  });

  test("has a briefing that names what each of them stands and falls with", async () => {
    // Word for word what the files say that somebody wrote.
    for (const [file, sides] of [
      ["match-swarm", "regulars,swarm"],
      ["match-regulars", "swarm,regulars"],
    ])
      expect((await load(`match-swarm:${sides}`)).briefing).toBe((await load(file ?? "")).briefing);
    expect((await load("match-swarm:guild,swarm")).briefing).toBe(
      "Take the points on the map, build up your base and tear down the hive. " +
        "If your headquarters falls, you have lost.",
    );
  });

  test("is refused if there is no such side, or no match", async () => {
    await expect(scenarioText("match-swarm:guild,dwarfs")).rejects.toThrow("regulars, swarm");
    await expect(scenarioText("match-swarm:guild")).rejects.toThrow("no match");
    await expect(scenarioText("sandbox:guild,swarm")).rejects.toThrow("no match");
  });

  test("every side has the words for it", () => {
    for (const { about, grows } of Object.values(SIDES)) {
      expect(about).toMatch(/^[A-Z].*\.$/);
      expect(grows).toMatch(/^[a-z].*[a-z]$/);
    }
  });
});

test("a name without sides is only that of a file", () => {
  expect(partsOf("hold-the-gap")).toEqual({ file: "hold-the-gap", sides: [] });
  expect(partsOf("match-swarm:guild,swarm")).toEqual({
    file: "match-swarm",
    sides: ["guild", "swarm"],
  });
});
