import { Alerts } from "./alerts.ts";
import { Sound } from "./audio/sound.ts";
import { anySeed, Battle } from "./battle.ts";
import { showBuildStamp } from "./build-stamp.ts";
import { Cards } from "./cards/cards.ts";
import { createDebugApi } from "./debug.ts";
import { DevPanel } from "./dev-panel.ts";
import { CameraInput } from "./input/camera-input.ts";
import { CameraPlaces } from "./input/camera-places.ts";
import { CameraSetting } from "./input/camera-setting.ts";
import { CtrlKey } from "./input/ctrl-key.ts";
import { RightButton } from "./input/right-button.ts";
import { shelf } from "./kept.ts";
import { keys } from "./keys.ts";
import { MatchSight } from "./match/match-sight.ts";
import { Minimap } from "./minimap.ts";
import { Pace } from "./pace.ts";
import { Opponent } from "./pages/opponent.ts";
import { Pages } from "./pages.ts";
import { PLAYER, Player } from "./player.ts";
import { View } from "./render/view.ts";
import type { SandboxPanel } from "./sandbox.ts";
import { make } from "./sight/dom.ts";
import { followKeys } from "./sight/key-hint.ts";
import { LastSeen } from "./sight/last-seen.ts";
import { LevelWords } from "./sight/level-words.ts";
import { teachManners } from "./sight/manners.ts";
import { loadPortraits } from "./sight/pictures.ts";
import { volumeMark } from "./sight/volume-mark.ts";
import { SimClient } from "./sim/client.ts";
import { learnsTogether } from "./sim/kinds.ts";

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
const camera = new CameraSetting(shelf());
const cameraInput = new CameraInput(surface, view, rightButton, camera);
const player = new Player(view, sim, surface, rightButton, page);
const battle = new Battle(view, sim, player, page);
const alerts = new Alerts(view, sim, player, battle, page);
const places = new CameraPlaces({
  rig: view.rig,
  post: () => view.commands.post,
  say: (words) => alerts.say(words),
  refused: () => player.refused(),
});
let sandbox: SandboxPanel | undefined;
/** Most battles need none of it, so it is loaded with the first one that does. */
async function openSandbox(): Promise<void> {
  const { SandboxPanel } = await import("./sandbox.ts");
  if (sandbox) return;
  sandbox = new SandboxPanel(view, sim, surface, player);
  page.append(sandbox.element);
}
battle.began = () => {
  alerts.clear();
  places.clear();
  levelWords.clear();
  match.clear();
  if (sim.info?.sandbox && !sandbox) void openSandbox();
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
const match = new MatchSight({ view, sim, player, alerts, minimap }, page);
cameraInput.zoomOver(page);
cameraInput.resting = () => minimap.pointed || keys.resting;
sim.onTerrain = (patch) => minimap.repaint(view.updateTerrain(patch));
sim.onSight = ({ picture, foggy, first }) => view.terrain.seen.take(picture, foggy, first);
const lastSeen = new LastSeen();
const levelWords = new LevelWords(PLAYER);
const sound = new Sound(view, sim, player, battle, alerts);
const pace = new Pace(sim);
const { volume } = sound;
const opponent = new Opponent(shelf());
const pages = new Pages({ view, sim, player, battle, volume, camera, opponent, sight: page });
const corner = make("div", "corner", pace.mark.speed, volumeMark(volume), pages.mark);
const squadSigns = player.back.signs.element;
page.prepend(lastSeen.element, squadSigns, levelWords.element, pace.mark.pause);
const cards = new Cards({
  surface,
  info: () => sim.info,
  mine: () => player.kinds,
  // Behind the menu, the settings and the start screen nothing opens either.
  busy: () => player.usesTool || keys.resting,
});
page.append(minimap.element, corner, cards.element);
showBuildStamp();
sim.onCrash = (message) => {
  status.textContent = message;
  status.className = "crash";
  status.hidden = false;
  console.error(message);
};

// Straight into a battle, for tests and for trying something out.
const wanted = new URLSearchParams(location.search);
const asked = wanted.get("scenario");
battle.watches = wanted.has("watch");
// Without anybody to make a difference, it would be the same match every time.
const seed = battle.watches ? anySeed() : undefined;
await Promise.all([asked ? battle.start(asked, seed) : pages.start(), portraits]);
status.hidden = true;
sound.load();

const panel = import.meta.env.DEV ? new DevPanel(view, sim, player) : undefined;
if (import.meta.env.DEV) window.rts = createDebugApi(sim, view, player, battle, alerts, sound);

let last = performance.now();
function draw(now: number): void {
  const seconds = Math.min(LONGEST_FRAME_SECONDS, Math.max(0, (now - last) / 1000));
  last = now;
  const elapsed = sim.playback.advance(seconds);
  const events = sim.playback.takeEvents();
  player.frame(now);
  match.frame(seconds);
  battle.frame(now);
  alerts.frame(seconds);
  pace.frame();
  pages.frame(seconds);
  const { frame } = sim.playback;
  view.render(frame, events, player.selection, seconds, elapsed, cameraInput.drive());
  const { newest } = sim.playback;
  const kinds = sim.info?.unit_kinds ?? [];
  lastSeen.update(newest?.marks ?? [], newest?.tick ?? 0, kinds, (...at) => view.onPage(...at));
  player.back.place();
  // If a whole side gets better at once, one line says so.
  if (!sim.watched && !learnsTogether(sim.info)) {
    levelWords.look(newest, player.roster.units, sim.info?.levels ?? [], view);
  }
  levelWords.frame(seconds, frame, view);
  minimap.frame(now);
  sound.frame(now, events, elapsed);
  sandbox?.frame();
  panel?.frame(now);
  cards.frame(now);
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
