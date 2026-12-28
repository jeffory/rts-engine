import { describe, expect, test } from "vitest";
import { SIDES, scenarioNames, scenarioText } from "../content.ts";
import { partsOf } from "../match/between.ts";
import { BATTLES, briefOn, called, change, NAMES, opponents } from "./battles.ts";

describe("the battles on the start screen", () => {
  test("are those that are meant to be played, and all exist", () => {
    const files = [...new Set(BATTLES.map(({ file }) => partsOf(file).file))];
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
    const sides = NAMES.map((offers) =>
      offers.map(({ own, against }) => own && `${own},${against}`),
    );
    const matches = [
      ...["regulars,swarm", "regulars,guild", "swarm,regulars"],
      ...["guild,regulars", "guild,swarm"],
    ];
    expect(sides).toEqual([[undefined], [undefined], matches, [undefined]]);
    expect(NAMES.flat()).toEqual(BATTLES);
    // Everybody can be played, and by the computer too.
    const everybody = new Set(Object.keys(SIDES));
    expect(new Set(NAMES[2]?.map(({ own }) => own))).toEqual(everybody);
    expect(new Set(NAMES[2]?.map(({ against }) => against))).toEqual(everybody);
    const names = NAMES.map((offers) => new Set(offers.map(({ name }) => name)));
    expect(names.map(({ size }) => size)).toEqual([1, 1, 1, 1]);
  });

  test("of a match are between the sides that they say", async () => {
    for (const { file, own, against } of NAMES[2] ?? []) {
      const { skirmish } = JSON.parse(await scenarioText(file));
      const sides = skirmish.sides.map(({ side }: { side: string }) => side);
      expect(sides, file).toEqual([own, against]);
    }
  });

  test("change with the sides, and nobody fights their own", () => {
    const offers = NAMES[2] ?? [];
    const pair = (own: string, against: string) => {
      const found = offers.find((offer) => offer.own === own && offer.against === against);
      if (!found) throw new Error(`no match of ${own} against ${against}`);
      return found;
    };
    const first = pair("regulars", "swarm");
    expect(change(offers, first, { own: "guild" })).toBe(pair("guild", "swarm"));
    expect(change(offers, pair("guild", "swarm"), { against: "regulars" })).toBe(
      pair("guild", "regulars"),
    );
    // The computer's guild only meets the Regulars.
    const guild = pair("regulars", "guild");
    expect(change(offers, guild, { own: "swarm" })).toBe(pair("swarm", "regulars"));
    expect(opponents(offers, first)).toEqual(["regulars", "swarm", "guild"]);
    expect(opponents(offers, pair("swarm", "regulars"))).toEqual(["regulars", "swarm"]);
    expect(opponents(offers, pair("guild", "regulars"))).toEqual(["regulars", "swarm", "guild"]);
    expect(opponents(offers, pair("guild", "swarm"))).toEqual(["regulars", "swarm"]);
    // Whoever takes the side of the other gives them their own.
    expect(change(offers, first, { own: "swarm" })).toBe(pair("swarm", "regulars"));
    expect(change(offers, first, { against: "regulars" })).toBe(pair("swarm", "regulars"));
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
    const all = await Promise.all(BATTLES.map(briefOn));
    const [gap, take] = all;
    const sandbox = all.at(-1);
    expect(gap?.about).toContain("Hold the post");
    expect(gap?.facts).toBe("8 waves in 10 minutes. The first comes after 100 seconds");
    expect(take?.about).toContain("Take the post");
    expect(take?.facts).toBe("4 units on your side");
    const theirs = { regulars: "command post", swarm: "hive", guild: "headquarters" };
    BATTLES.forEach(({ against }, i) => {
      if (!against) return;
      const main = theirs[against as keyof typeof theirs];
      expect(all[i]?.about).toContain(`tear down the ${main}`);
      expect(all[i]?.facts).toMatch(/^7 points to take/);
    });
    expect(sandbox?.about).toContain("Nothing to hold");
    expect(sandbox?.facts).toBe("8 units on your side");
  });

  test("have a name, and so does any other scenario", () => {
    expect(called("hold-the-gap")).toBe("Hold the gap");
    expect(called("match-regulars")).toBe("Skirmish");
    expect(called("match-swarm:guild,swarm")).toBe("Skirmish");
    expect(called("bunker-stormed")).toBe("Bunker stormed");
  });
});
