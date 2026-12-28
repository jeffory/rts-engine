/** Game data and scenarios, bundled as text. Only the simulation parses them. */

import { between, partsOf, type SideText } from "./match/between.ts";
import { completeScenario, joinData } from "./sim/module.ts";

export const GAME_DATA = joinData(
  import.meta.glob<string>("../../data/*.json", { query: "?raw", import: "default", eager: true }),
);

/** What a player can be told about the sides of a match, by name. */
export const SIDES: Readonly<Record<string, SideText>> = JSON.parse(GAME_DATA).sides;

const files = import.meta.glob<string>("../../scenarios/*.json", {
  query: "?raw",
  import: "default",
});

export function scenarioNames(): string[] {
  return Object.keys(files).map((path) => path.replace(/^.*\/|\.json$/g, ""));
}

/** Everybody sees everything without `fog`, whatever the scenario says. */
export async function scenarioText(name: string, fog = true): Promise<string> {
  const file = files[`../../scenarios/${partsOf(name).file}.json`];
  if (!file)
    throw new Error(`no scenario called ${name}. There are: ${scenarioNames().join(", ")}`);
  const whole = await completeScenario(await file(), (name) => scenarioText(name));
  const text = between(whole, name, SIDES);
  return fog ? text : JSON.stringify({ ...JSON.parse(text), fog });
}
