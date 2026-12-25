import { scenarioText, UNIT_DATA } from "./content.ts";
import { createDebugApi } from "./debug.ts";
import { View } from "./render/view.ts";
import { SimClient } from "./sim/client.ts";

const MARKER_SIZES: Record<string, number> = { light_vehicle: 2.2, heavy_vehicle: 3.2 };

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`index.html has no #${id}`);
  return found;
}

const status = element("status");
const view = new View(element("view"));
const sim = new SimClient();
let crashed = false;
sim.onCrash = (message) => {
  crashed = true;
  status.textContent = message;
  console.error(message);
};

const name = new URLSearchParams(location.search).get("scenario") ?? "moving-dots";
const info = await sim.load(UNIT_DATA, await scenarioText(name));
view.setMap(info.map_size_m);

let last = performance.now();
function draw(now: number): void {
  sim.playback.advance((now - last) / 1000);
  last = now;
  const sizes = sim.info?.unit_kinds.map((kind) => MARKER_SIZES[kind] ?? 1) ?? [];
  view.render(sim.playback.frame, sizes);
  if (!crashed) {
    const { newest } = sim.playback;
    status.textContent = `Tick ${newest?.tick ?? 0}, ${newest?.count ?? 0} entities`;
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

if (import.meta.env.DEV) window.rts = createDebugApi(sim, view);
