/** Unit data and scenarios, bundled as text. Only the simulation parses them. */

import units from "../../data/units.json?raw";

export const UNIT_DATA = units;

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
  return file();
}
