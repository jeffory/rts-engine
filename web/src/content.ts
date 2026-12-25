/** Game data and scenarios, bundled as text. Only the simulation parses them. */

import { completeScenario, joinData } from "./sim/module.ts";

export const GAME_DATA = joinData(
  import.meta.glob<string>("../../data/*.json", { query: "?raw", import: "default", eager: true }),
);

const files = import.meta.glob<string>("../../scenarios/*.json", {
  query: "?raw",
  import: "default",
});

export function scenarioNames(): string[] {
  return Object.keys(files).map((path) => path.replace(/^.*\/|\.json$/g, ""));
}

export async function scenarioText(name: string): Promise<string> {
  const file = files[`../../scenarios/${name}.json`];
  if (!file)
    throw new Error(`no scenario called ${name}. There are: ${scenarioNames().join(", ")}`);
  return completeScenario(await file(), scenarioText);
}
