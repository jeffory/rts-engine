/** The pages over the field: the start screen, and the menu and the settings during a battle. */

import type { Volume } from "./audio/volume.ts";
import { anySeed, type Battle } from "./battle.ts";
import { icon } from "./icons.ts";
import type { CameraSetting } from "./input/camera-setting.ts";
import { keys } from "./keys.ts";
import { BATTLES, called, type Offer, WATCHED_FROM } from "./pages/battles.ts";
import { MenuPage } from "./pages/menu-page.ts";
import type { Opponent } from "./pages/opponent.ts";
import { SettingsPage } from "./pages/settings-page.ts";
import { Stage } from "./pages/stage.ts";
import { StartPage } from "./pages/start-page.ts";
import type { Player } from "./player.ts";
import type { View } from "./render/view.ts";
import { make, makeButton, name, show } from "./sight/dom.ts";
import { hint } from "./sight/key-hint.ts";
import type { SimClient } from "./sim/client.ts";

type Where = "start" | "battle" | "menu" | "settings";

/** The field goes dark for this long before another one is there. As long as in the styles. */
const COVER_MS = 260;

export interface PagesUse {
  view: View;
  sim: SimClient;
  player: Player;
  battle: Battle;
  volume: Volume;
  camera: CameraSetting;
  opponent: Opponent;
  /** What belongs to the battle, and is out of reach meanwhile. */
  sight: HTMLElement;
}

export class Pages {
  /** Opens the menu with the mouse. */
  readonly mark = makeButton("tool", icon("menu"), hint("away"));
  readonly #use: PagesUse;
  readonly #stage: Stage;
  readonly #start: StartPage;
  readonly #menu: MenuPage;
  readonly #settings: SettingsPage;
  #where: Where = "battle";
  /** Where Escape leads from the settings. */
  #from: Where = "start";
  /** Whether the battle stands still when the player is back in it. */
  #stood = false;
  /** Counts what is shown behind the start screen, so that only the last one counts. */
  #run = 0;
  #loaded: Promise<void> = Promise.resolve();
  /** The same once it can be seen as well. */
  #shown: Promise<void> = Promise.resolve();
  /** While the camera is on its way into a battle. */
  #leaving = false;

  constructor(use: PagesUse) {
    this.#use = use;
    const { view, sim, player, battle } = use;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    this.#stage = new Stage(view.rig, () => still.matches);
    this.#start = new StartPage({
      onPage: (x, z, up) => view.onPage(x, z, up),
      chose: () => this.#offer(),
      opponent: use.opponent,
      begin: () => void this.#begin(),
      settings: () => this.#openSettings(),
    });
    this.#menu = new MenuPage({
      goOn: () => this.#goOn(),
      again: () => this.#again(),
      settings: () => this.#openSettings(),
      leave: () => this.#leave(),
    });
    this.#settings = new SettingsPage({
      volume: use.volume,
      camera: use.camera,
      pace: () => ({ speed: sim.pace.speed, paused: this.#stood }),
      setSpeed: (speed) => void sim.setPace({ speed }),
      setPaused: (paused) => {
        this.#stood = paused;
      },
      tryOut: (speed) => this.#stage.tryOut(speed),
      back: () => this.#closeSettings(),
    });
    const pages = make("div");
    pages.id = "pages";
    pages.append(this.#start.element, this.#menu.element, this.#settings.element);
    document.body.append(pages);

    name(this.mark, "Menu");
    this.mark.title = "Menu";
    this.mark.addEventListener("click", () => this.#openMenu());
    player.nothingLeft = () => this.#openMenu();
    battle.left = () => this.#leave();
    // Early, as a page has the keyboard to itself. Only the end of a battle comes first.
    addEventListener("keydown", (event) => this.#key(event), { capture: true });
    this.#go("battle");
  }

  /**
   * The start screen, with a battle behind it that does not begin yet. Resolves
   * once that is loaded, and there is something to draw.
   */
  async start(): Promise<void> {
    this.#use.battle.waits = true;
    this.#go("start");
    await this.#start.load();
    this.#offer();
    await this.#loaded;
  }

  /** Call once per drawn frame. */
  frame(seconds: number): void {
    if (this.#where !== "battle") this.#stage.frame(seconds);
    if (this.#where === "start") this.#start.frame();
    document.body.classList.toggle("trying", this.#stage.trying);
  }

  #go(to: Where): void {
    this.#where = to;
    document.body.dataset.where = to;
    keys.resting = to !== "battle";
    this.#use.sight.inert = to !== "battle";
    for (const [where, { element }] of [
      ["start", this.#start],
      ["menu", this.#menu],
      ["settings", this.#settings],
    ] as const) {
      show(element, where === to);
      if (where === to) element.focus();
    }
    // Nobody in the battle hears of a key or a button that is let go meanwhile.
    dispatchEvent(new Event("blur"));
  }

  #key(event: KeyboardEvent): void {
    if (this.#where === "battle") {
      if (event.repeat || keys.wish(event) !== "settings") return;
      this.#openSettings();
      event.stopImmediatePropagation();
      return;
    }
    event.stopImmediatePropagation();
    if (this.#leaving) {
      event.preventDefault();
      return;
    }
    const browser = event.ctrlKey || event.altKey || event.metaKey;
    if (browser && !this.#settings.asking) return;
    if (this.#where === "start") this.#start.key(event);
    else if (this.#where === "menu") this.#menu.key(event);
    else this.#settings.key(event);
  }

  /** Stops the battle, and remembers whether the player had done so already. */
  #halt(): void {
    const { sim } = this.#use;
    this.#stood = sim.pace.paused;
    void sim.setPace({ paused: true });
  }

  #openMenu(): void {
    const { battle } = this.#use;
    if (this.#where === "battle") this.#halt();
    this.#menu.open(called(battle.name), battle.over);
    this.#go("menu");
  }

  #openSettings(): void {
    if (this.#where === "battle") this.#halt();
    this.#from = this.#where;
    const to = { start: "Back", battle: "Back to the battle", menu: "Back to the menu" };
    const battle = this.#from !== "start";
    this.#settings.open(to[this.#from as keyof typeof to], battle);
    // The buttons at the lower edge stay in sight then, and show the new keys at once.
    const { selection } = this.#use.player;
    document.body.classList.toggle("bench-shown", battle && selection.size > 0);
    this.#go("settings");
  }

  #closeSettings(): void {
    if (this.#from === "battle") this.#goOn();
    else if (this.#from === "menu") this.#openMenu();
    else this.#go("start");
  }

  #goOn(): void {
    this.#go("battle");
    void this.#use.sim.setPace({ paused: this.#stood });
  }

  #again(): void {
    this.#go("battle");
    void this.#use.battle.again();
  }

  /** The battle is thrown away, and the same one is offered afresh. */
  #leave(): void {
    const { name, watches } = this.#use.battle;
    this.#start.chosen = BATTLES.find(({ file }) => file === name) ?? this.#start.chosen;
    this.#start.watches = watches;
    // Whoever loads the page again after that does not want that battle any more.
    history.replaceState(null, "", location.pathname);
    void this.start();
  }

  #offer(): void {
    const run = ++this.#run;
    this.#loaded = this.#load(this.#start.chosen, run);
    this.#shown = this.#loaded.then(() => this.#uncover(run));
  }

  /** Loads a battle that stands still from its first moment on. */
  async #load({ file, waits }: Offer, run: number): Promise<void> {
    const { sim, battle, opponent } = this.#use;
    battle.level = opponent.level;
    battle.watches = this.#start.watches;
    document.body.classList.add("covered");
    const dark = new Promise((done) => setTimeout(done, sim.info ? COVER_MS : 0));
    await Promise.all([sim.setPace({ paused: true, speed: 1 }), dark]);
    if (run !== this.#run) return;
    // Once more: a battle that was to start again may have gone on meanwhile.
    void sim.setPace({ paused: true });
    // The first one is as the scenario has it. After that the luck is another each time.
    await battle.start(file, sim.info ? anySeed() : undefined);
    if (run !== this.#run) return;
    this.#stage.wait(waits);
  }

  async #uncover(run: number): Promise<void> {
    const { units, things, moving } = this.#use.view;
    await Promise.all([units.ready, things.ready, moving.ready]);
    // The first frames take long, as everything goes to the graphics card.
    for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(done));
    if (run === this.#run) document.body.classList.remove("covered");
  }

  async #begin(): Promise<void> {
    if (this.#leaving) return;
    this.#leaving = this.#start.element.inert = true;
    const { classList } = document.body;
    await this.#shown;
    classList.add("leaving");
    const { watches, chosen } = this.#start;
    await this.#stage.go(watches ? WATCHED_FROM : chosen.begins);
    classList.remove("leaving");
    this.#leaving = this.#start.element.inert = this.#use.battle.waits = false;
    this.#go("battle");
    await this.#use.sim.setPace({ paused: false });
  }
}
