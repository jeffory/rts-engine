import { Sound } from "./audio/sound.ts";
import { showVolumeControl } from "./audio/volume-control.ts";
import { Battle } from "./battle.ts";
import { showBuildStamp } from "./build-stamp.ts";
import { createDebugApi } from "./debug.ts";
import { DevPanel } from "./dev-panel.ts";
import { CameraInput } from "./input/camera-input.ts";
import { RightButton } from "./input/right-button.ts";
import { Minimap } from "./minimap.ts";
import { PLAYER, Player } from "./player.ts";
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
const view = new View(surface, () => sim.info, PLAYER);
const rightButton = new RightButton(surface);
const cameraInput = new CameraInput(surface, view, rightButton);
const player = new Player(view, sim, surface, rightButton);
const battle = new Battle(view, sim, player);
const minimap = new Minimap(view, sim, player);
document.body.append(minimap.element);
cameraInput.zoomOver(minimap.element);
cameraInput.resting = () => minimap.pointed;
sim.onTerrain = (patch) => minimap.repaint(view.updateTerrain(patch));
const sound = new Sound(view, sim, player, battle);
showVolumeControl(sound.volume);
showBuildStamp();
sim.onCrash = (message) => {
  status.textContent = message;
  status.hidden = false;
  console.error(message);
};

const name = new URLSearchParams(location.search).get("scenario") || "hold-the-gap";
await battle.start(name);
status.hidden = true;
sound.load();

const panel = import.meta.env.DEV ? new DevPanel(view, sim, surface, player) : undefined;
if (import.meta.env.DEV) window.rts = createDebugApi(sim, view, player, battle, sound);

let last = performance.now();
function draw(now: number): void {
  const seconds = Math.min(LONGEST_FRAME_SECONDS, Math.max(0, (now - last) / 1000));
  last = now;
  const elapsed = sim.playback.advance(seconds);
  const events = sim.playback.takeEvents();
  player.frame(now);
  battle.frame(now);
  const { frame } = sim.playback;
  view.render(frame, events, player.selection, seconds, elapsed, cameraInput.drive());
  minimap.frame(now);
  sound.frame(now, events, elapsed);
  panel?.frame(now);
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
