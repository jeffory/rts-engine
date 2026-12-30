import { describe, expect, test } from "vitest";
import { GAME_DATA, scenarioText } from "../content.ts";
import { LEVELS, Opponent, playedOn } from "./opponent.ts";

const shelfOf = (kept: Record<string, string> = {}) => ({
  getItem: (name: string) => kept[name] ?? null,
  setItem: (name: string, value: string) => {
    kept[name] = value;
  },
});

describe("the computer as an opponent", () => {
  test("plays as usual until the player wants it easier, and that is remembered", () => {
    const shelf = shelfOf();
    const opponent = new Opponent(shelf);
    expect(opponent.level).toBeUndefined();
    opponent.level = "easier";
    expect(new Opponent(shelf).level).toBe("easier");
    opponent.level = undefined;
    expect(new Opponent(shelf).level).toBeUndefined();
    // Whatever else is there comes from another version of the game.
    const strange = shelfOf({ opponent: '{"level":"impossible"}' });
    expect(new Opponent(strange).level).toBeUndefined();
  });

  test("can be harder as well, by the name that the plans have for it", async () => {
    const shelf = shelfOf();
    new Opponent(shelf).level = "harder";
    const { level } = new Opponent(shelf);
    expect(level).toBe("harder");
    const { sides } = JSON.parse(playedOn(await scenarioText("match-regulars"), level)).skirmish;
    expect(sides.map(({ plays }: { plays?: string }) => plays)).toEqual([undefined, "harder"]);
  });

  test("gets its level in the scenario, and nobody else does", async () => {
    const text = await scenarioText("match-swarm");
    expect(playedOn(text, undefined)).toBe(text);
    const { sides } = JSON.parse(playedOn(text, "easier")).skirmish;
    expect(sides.map(({ plays }: { plays?: string }) => plays)).toEqual([undefined, "easier"]);
    // Other battles have nobody who plays like that.
    const other = await scenarioText("hold-the-gap");
    expect(playedOn(other, "easier")).toBe(other);
  });

  test("plays every side if the player only wants to watch, and on the same level", async () => {
    interface Side {
      computer?: boolean;
      plays?: string;
    }
    const sidesOf = (text: string): Side[] => JSON.parse(text).skirmish.sides;
    const text = await scenarioText("match-swarm");
    const usual = sidesOf(playedOn(text, undefined, true));
    expect(usual.map(({ computer, plays }) => [computer, plays])).toEqual([
      [true, undefined],
      [true, undefined],
    ]);
    const harder = sidesOf(playedOn(text, "harder", true));
    expect(harder.map(({ computer, plays }) => [computer, plays])).toEqual([
      [true, "harder"],
      [true, "harder"],
    ]);
    // There is nobody to play the other battles.
    const other = await scenarioText("hold-the-gap");
    expect(playedOn(other, undefined, true)).toBe(other);
  });

  test("has every level with every side that it plays", () => {
    const { sides } = JSON.parse(GAME_DATA);
    const plans = Object.values<{ plan?: { levels?: object } }>(sides).flatMap(
      ({ plan }) => plan ?? [],
    );
    expect(plans.length).toBeGreaterThan(1);
    const names = LEVELS.flatMap(({ level }) => level ?? []);
    for (const { levels = {} } of plans) expect(Object.keys(levels)).toEqual(names);
  });
});
