import { Alerts } from "./alerts.ts";
import { Sound } from "./audio/sound.ts";
import { Battle } from "./battle.ts";
import { showBuildStamp } from "./build-stamp.ts";
import { createDebugApi } from "./debug.ts";
import { DevPanel } from "./dev-panel.ts";
import { CameraInput } from "./input/camera-input.ts";
import { CameraPlaces } from "./input/camera-places.ts";
import { CtrlKey } from "./input/ctrl-key.ts";
import { RightButton } from "./input/right-button.ts";
import { keys } from "./keys.ts";
import { Minimap } from "./minimap.ts";
import { Pace } from "./pace.ts";
import { PLAYER, Player } from "./player.ts";
import { View } from "./render/view.ts";
import { make } from "./sight/dom.ts";
import { followKeys } from "./sight/key-hint.ts";
import { LastSeen } from "./sight/last-seen.ts";
import { teachManners } from "./sight/manners.ts";
import { Menu } from "./sight/menu.ts";
import { loadPortraits } from "./sight/pictures.ts";
import { volumeMark } from "./sight/volume-mark.ts";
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
const page = element("sight");
const portraits = loadPortraits();
teachManners(document);
followKeys(document);
void keys.ask();
const sim = new SimClient(PLAYER);
const view = new View(surface, () => sim.info, PLAYER);
const rightButton = new RightButton(surface);
const cameraInput = new CameraInput(surface, view, rightButton);
const player = new Player(view, sim, surface, rightButton, page);
const battle = new Battle(view, sim, player, page);
const alerts = new Alerts(view, sim, player, battle, page);
const places = new CameraPlaces({
  rig: view.rig,
  post: () => view.commands.post,
  say: (words) => alerts.say(words),
  refused: () => player.refused(),
});
battle.began = () => {
  alerts.clear();
  places.clear();
};
const ctrl = new CtrlKey();
ctrl.tapped = () => player.toggleGroups();
// With W, which moves the camera, it closes the page, and no page can prevent that.
addEventListener("beforeunload", (event) => {
  if (!ctrl.held || !battle.goesOn) return;
  event.preventDefault();
  // Whoever stays goes on with it when they are ready.
  void sim.setPace({ paused: true });
});
const minimap = new Minimap(view, sim, player, alerts.log, places.saved);
cameraInput.zoomOver(page);
cameraInput.resting = () => minimap.pointed;
sim.onTerrain = (patch) => minimap.repaint(view.updateTerrain(patch));
sim.onSight = ({ picture, foggy, first }) => view.terrain.seen.take(picture, foggy, first);
const lastSeen = new LastSeen();
const sound = new Sound(view, sim, player, battle, alerts);
const pace = new Pace(sim);
const menu = new Menu(() => battle.again(), pace.mark.buttons);
const corner = make("div", "corner", pace.mark.speed, volumeMark(sound.volume), menu.element);
page.prepend(lastSeen.element, pace.mark.pause);
page.append(minimap.element, corner);
showBuildStamp();
sim.onCrash = (message) => {
  status.textContent = message;
  status.className = "crash";
  status.hidden = false;
  console.error(message);
};

const name = new URLSearchParams(location.search).get("scenario") || "hold-the-gap";
await Promise.all([battle.start(name), portraits]);
status.hidden = true;
sound.load();

const panel = import.meta.env.DEV ? new DevPanel(view, sim, surface, player) : undefined;
if (import.meta.env.DEV) window.rts = createDebugApi(sim, view, player, battle, alerts, sound);

let last = performance.now();
function draw(now: number): void {
  const seconds = Math.min(LONGEST_FRAME_SECONDS, Math.max(0, (now - last) / 1000));
  last = now;
  const elapsed = sim.playback.advance(seconds);
  const events = sim.playback.takeEvents();
  player.frame(now);
  battle.frame(now);
  alerts.frame(seconds);
  pace.frame();
  const { frame } = sim.playback;
  view.render(frame, events, player.selection, seconds, elapsed, cameraInput.drive());
  const { newest } = sim.playback;
  const kinds = sim.info?.unit_kinds ?? [];
  lastSeen.update(newest?.marks ?? [], newest?.tick ?? 0, kinds, (...at) => view.onPage(...at));
  minimap.frame(now);
  sound.frame(now, events, elapsed);
  panel?.frame(now);
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
