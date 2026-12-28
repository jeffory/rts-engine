/** Who fights whom in a match. One scenario is enough for all of them. */

import { label } from "../words.ts";

/** What `data/sides.json` says about a side that a player can read. */
export interface SideText {
  about: string;
  /** How it gets stronger, as a part of a sentence. */
  grows: string;
  main: string;
}

/**
 * The name of a scenario in two parts: that of its file, and the sides in it if
 * it says who they are. In `match-swarm:guild,swarm` the player has the guild.
 */
export function partsOf(name: string): { file: string; sides: string[] } {
  const [file = "", sides] = name.split(":");
  return { file, sides: sides?.split(",") ?? [] };
}

/** What the player of a side has to do against another one. */
export function briefing(own: SideText, other: SideText): string {
  const [mine, theirs] = [own, other].map(({ main }) => label(main, 1).toLowerCase());
  return (
    `Take the points on the map, ${own.grows} and tear down the ${theirs}. ` +
    `If your ${mine} falls, you have lost.`
  );
}

/** The same match between others. They come in the order that the scenario has. */
export function between(
  scenario: string,
  name: string,
  known: Readonly<Record<string, SideText>>,
): string {
  const { sides } = partsOf(name);
  if (sides.length === 0) return scenario;
  const { skirmish, ...rest } = JSON.parse(scenario);
  const texts = sides.map((side) => known[side]);
  const [own, other] = texts;
  if (
    !skirmish ||
    sides.length !== skirmish.sides.length ||
    !own ||
    !other ||
    !texts.every(Boolean)
  )
    throw new Error(`no match is called ${name}. There are: ${Object.keys(known).join(", ")}`);
  const camps = skirmish.sides.map((camp: object, i: number) => ({ ...camp, side: sides[i] }));
  const match = { ...skirmish, sides: camps };
  return JSON.stringify({ ...rest, name, briefing: briefing(own, other), skirmish: match });
}
