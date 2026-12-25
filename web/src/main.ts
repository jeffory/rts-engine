import { GAME_DATA, scenarioText } from "./content.ts";
import { createDebugApi } from "./debug.ts";
import { DevPanel } from "./dev-panel.ts";
import { CameraInput } from "./input/camera-input.ts";
import { Player } from "./player.ts";
import { View } from "./render/view.ts";
import { SimClient } from "./sim/client.ts";

/** A stall longer than this is skipped, not caught up on. */
const LONGEST_FRAME_SECONDS = 0.1;

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`index.html has no #${id}`);
  return found;
}

const status = element("status");
const surface = element("view");
const sim = new SimClient();
const view = new View(surface, () => sim.info);
const cameraInput = new CameraInput(surface, view.rig);
const player = new Player(view, sim, surface);
sim.onTerrain = (patch) => view.updateTerrain(patch);
sim.onCrash = (message) => {
  status.textContent = message;
  status.hidden = false;
  console.error(message);
};

const name = new URLSearchParams(location.search).get("scenario") ?? "sandbox";
const info = await sim.load(GAME_DATA, await scenarioText(name));
view.setMap(info.map_size_m);
status.hidden = true;

const panel = import.meta.env.DEV ? new DevPanel(view, sim, surface, player) : undefined;
if (import.meta.env.DEV) window.rts = createDebugApi(sim, view, player);

let last = performance.now();
function draw(now: number): void {
  const seconds = Math.min(LONGEST_FRAME_SECONDS, Math.max(0, (now - last) / 1000));
  last = now;
  const elapsed = sim.playback.advance(seconds);
  const events = sim.playback.takeEvents();
  player.frame(now);
  const { frame } = sim.playback;
  view.render(frame, events, player.selection, seconds, elapsed, cameraInput.drive());
  panel?.frame(now);
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
