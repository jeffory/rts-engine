/** Settings on one page: sound, camera, how fast the battle goes, and every key. */

import type { Volume } from "../audio/volume.ts";
import { icon } from "../icons.ts";
import { type CameraSetting, SPEEDS } from "../input/camera-setting.ts";
import { type Key, keyOf, whyNot } from "../keys/key.ts";
import { keys, WISHES, type Wish } from "../keys.ts";
import { SPEEDS as PACES } from "../pace.ts";
import { make, makeButton, press, show, write } from "../sight/dom.ts";
import { hint } from "../sight/key-hint.ts";
import { LIST, type Row } from "../sight/key-list.ts";
import type { Pace } from "../sim/client.ts";
import { walk } from "./walk.ts";

/** Which parts of the list stand below each other. */
const COLUMNS = [["Camera", "The battle"], ["Orders", "Engineers"], ["Selecting"]] as const;
/** More of them are only counted. */
const MOST_NAMED = 4;

export interface SettingsUse {
  volume: Volume;
  camera: CameraSetting;
  /** How the battle goes on when the player is back in it. */
  pace(): Pace;
  setSpeed(speed: number): void;
  setPaused(paused: boolean): void;
  /** Shows what a speed of the camera is like. */
  tryOut(speed: number): void;
  back(): void;
}

/** A key that is being changed. */
interface Question {
  wish: Wish;
  /** Pressed for it, but it does something else already. */
  taken?: Key;
  /** Why the one that was pressed cannot be had. */
  why?: string;
}

export class SettingsPage {
  readonly element = make("section", "settings");
  readonly #use: SettingsUse;
  readonly #back = makeButton("back");
  readonly #buttons = new Map<Wish, HTMLButtonElement>();
  readonly #says = make("p", "changed");
  readonly #undo = makeButton("", "Undo");
  readonly #reset = makeButton("", "Original keys");
  readonly #ask = make("div", "ask");
  readonly #all = make("div", "keys");
  readonly #edges: readonly [on: HTMLElement, off: HTMLElement];
  readonly #pace: HTMLElement;
  readonly #pause = makeButton("pause", icon("pause"), "Paused");
  readonly #speeds: readonly HTMLElement[];
  /** What is said about moving the camera, as only some of it is always true. */
  readonly #moving = make("dd");
  #question: Question | undefined;

  constructor(use: SettingsUse) {
    this.#use = use;
    const { element } = this;
    element.tabIndex = -1;
    element.setAttribute("aria-label", "Settings");
    this.#back.addEventListener("click", use.back);

    this.#speeds = PACES.map((speed) => {
      const button = makeButton("", speed === 0.5 ? "½×" : `${speed}×`);
      button.addEventListener("click", () => {
        use.setSpeed(speed);
        this.#refresh();
      });
      return button;
    });
    this.#pause.addEventListener("click", () => {
      use.setPaused(!use.pace().paused);
      this.#refresh();
    });
    this.#pace = setting(
      "Speed of the battle",
      make("div", "choice", this.#pause, ...this.#speeds),
    );
    const edge = (label: string, edges: boolean) => {
      const button = makeButton("", label);
      button.addEventListener("click", () => {
        use.camera.change({ edges });
        this.#refresh();
      });
      return button;
    };
    this.#edges = [edge("On", true), edge("Off", false)];

    this.#undo.addEventListener("click", () => {
      keys.undo();
      show(this.#undo, false);
      this.#refresh();
    });
    this.#reset.addEventListener("click", () => {
      keys.reset();
      show(this.#undo, true);
      this.#refresh();
      write(this.#says, "All keys are as they were at first.");
    });
    this.#says.setAttribute("role", "status");
    this.#ask.setAttribute("role", "alertdialog");
    this.#ask.setAttribute("aria-label", "New key");
    const all = this.#all;
    all.append(
      ...COLUMNS.map((names) => make("div", "", ...names.map((name) => this.#section(name)))),
    );
    // The wheel zooms everywhere else.
    all.addEventListener("wheel", (event) => event.stopPropagation());
    // The last rows fade while there are more below.
    const more = () => {
      const below = all.scrollHeight - all.clientHeight - all.scrollTop;
      all.classList.toggle("fading", below > 1);
    };
    all.addEventListener("scroll", more);
    new ResizeObserver(more).observe(all);
    element.append(
      make("header", "", make("h1", "", "Settings"), make("i", "scale"), this.#back),
      make(
        "div",
        "strip",
        setting("Volume", this.#volume()),
        this.#speed(),
        setting("Screen edges move the camera", make("div", "choice", ...this.#edges)),
        this.#pace,
      ),
      all,
      make("footer", "", this.#says, make("div", "links", this.#undo, this.#reset)),
    );
    // Whoever clicks elsewhere wants to leave the key as it is.
    element.addEventListener("pointerdown", ({ target }) => {
      if (this.#question && target instanceof Element && !target.closest(".ask, .key")) {
        this.#stop();
      }
    });
  }

  /** `to` says where Escape leads, and `battle` whether there is one. */
  open(to: string, battle: boolean): void {
    this.#stop();
    this.#back.replaceChildren(to, hint("away"));
    show(this.#pace, battle);
    show(this.#undo, false);
    this.#refresh();
  }

  /** Whether the next key is meant to be a new one for something. */
  get asking(): boolean {
    return this.#question !== undefined;
  }

  key(event: KeyboardEvent): void {
    if (this.#question) {
      this.#answer(event, this.#question);
      return;
    }
    const wish = event.repeat ? undefined : keys.released(event);
    if (wish === "away" || wish === "settings") this.#use.back();
    else walk(this.element, event);
  }

  #answer(event: KeyboardEvent, { wish, taken }: Question): void {
    if (keys.released(event) === "away") {
      event.preventDefault();
      this.#stop();
      return;
    }
    if (taken) {
      // These press the button that has the focus, or go to the other one.
      const { target } = event;
      const onButton = target instanceof Element && target.closest(".ask") !== null;
      if (onButton && ["Enter", "Space", "Tab"].includes(event.code)) return;
      if (walk(this.#ask, event)) return;
    }
    event.preventDefault();
    if (event.repeat) return;
    const [why, key] = [whyNot(event), keyOf(event)];
    const holder = keys.holder(key);
    if (why) this.#askFor({ wish, why });
    else if (keys.of(wish) === key) this.#stop();
    // A second key of something gives way without a question.
    else if (holder && holder !== wish && keys.of(holder) === key)
      this.#askFor({ wish, taken: key });
    else this.#give(wish, key);
  }

  #give(wish: Wish, key: Key): void {
    const holder = keys.holder(key);
    this.#stop();
    keys.give(wish, key);
    show(this.#undo, true);
    this.#refresh();
    const changed = holder && keys.of(holder) !== key ? [wish, holder] : [wish];
    const parts = changed.flatMap((some, i) => [
      `${i > 0 ? ", and " : ""}${WISHES[some].name} is now on `,
      make("b", "", keys.label(some)),
    ]);
    this.#says.replaceChildren(...parts, ".");
    for (const some of changed) {
      const button = this.#buttons.get(some);
      button?.classList.remove("fresh");
      // Read once, so that it lights up from the beginning again.
      void button?.offsetWidth;
      button?.classList.add("fresh");
    }
    this.#buttons.get(wish)?.focus();
  }

  /** Asks for the new key, or what to do if it is taken. */
  #askFor(question: Question): void {
    this.#stop();
    const { wish, taken, why } = question;
    const button = this.#buttons.get(wish);
    if (!button) return;
    this.#question = question;
    this.element.classList.add("asking");
    press(button, true);
    const { name } = WISHES[wish];
    const leave = makeButton("", "Leave it", hint("away"));
    leave.addEventListener("click", () => this.#stop());
    const holder = taken && keys.holder(taken);
    if (taken && holder) {
      this.#buttons.get(holder)?.classList.add("holder");
      const wanted = () => make("b", "", keys.name(taken));
      const swap = makeButton("main", "Swap the two", make("kbd", "", "Enter"));
      swap.addEventListener("click", () => this.#give(wish, taken));
      this.#ask.replaceChildren(
        make("p", "", wanted(), " is taken: ", make("b", "", WISHES[holder].name)),
        make(
          "p",
          "after",
          `${name} would get `,
          wanted(),
          `, and ${WISHES[holder].name} `,
          make("b", "", keys.label(wish)),
          ".",
        ),
        make("div", "links", swap, leave),
        make("p", "after", "Or press another key"),
      );
      this.#place(button, this.#buttons.get(holder));
      swap.focus();
      return;
    }
    button.replaceChildren(make("kbd", "", "?"));
    this.#ask.replaceChildren(
      make("p", "", make("b", "", name), ": press the new key"),
      ...(why ? [make("p", "why", why)] : []),
      make("div", "links", leave),
    );
    this.#place(button);
    button.focus();
  }

  /** Puts the question below a key. Above it if the list ends there, or it would hide `about`. */
  #place(button: HTMLElement, about?: HTMLElement): void {
    const [ask, all] = [this.#ask, this.#all];
    ask.classList.remove("up");
    const room = all.scrollHeight;
    button.closest(".row")?.append(ask);
    const [box, its] = [ask.getBoundingClientRect(), about?.getBoundingClientRect()];
    const covers =
      its &&
      its.left < box.right &&
      its.right > box.left &&
      its.top < box.bottom &&
      its.bottom > box.top;
    ask.classList.toggle("up", covers || all.scrollHeight > room);
    ask.scrollIntoView({ block: "nearest" });
  }

  #stop(): void {
    const asked = this.#question;
    this.#question = undefined;
    this.#ask.remove();
    this.element.classList.remove("asking");
    for (const button of this.#buttons.values()) button.classList.remove("holder");
    if (!asked) return;
    const button = this.#buttons.get(asked.wish);
    if (!button) return;
    button.replaceChildren(hint(asked.wish));
    press(button, false);
    button.focus();
  }

  #refresh(): void {
    const { camera } = this.#use;
    const { changed } = keys;
    for (const [wish, button] of this.#buttons) {
      const { name, key } = WISHES[wish];
      const moved = changed.includes(wish);
      button.classList.toggle("moved", moved);
      button.title = moved ? `At first it was ${keys.name(key)}` : "Click to change it";
      button.setAttribute("aria-label", `${name}: ${keys.label(wish)}. Change it`);
    }
    this.#reset.disabled = changed.length === 0;
    const names =
      changed.length > MOST_NAMED
        ? `${changed.length} keys`
        : changed.map((wish) => WISHES[wish].name).join(", ");
    write(
      this.#says,
      names
        ? `Changed: ${names}`
        : "Click on a key with a line below it to change it. The others stay as they are.",
    );
    const [on, off] = this.#edges;
    press(on, camera.edges);
    press(off, !camera.edges);
    write(this.#moving, `Move. So do arrow keys${camera.edges ? " and screen edges" : ""}`);
    const { paused, speed } = this.#use.pace();
    press(this.#pause, paused);
    this.#speeds.forEach((button, i) => {
      press(button, PACES[i] === speed);
    });
  }

  #section(about: string): HTMLElement {
    const rows = LIST.find((some) => some.about === about)?.rows ?? [];
    const all = make("dl", "", ...rows.map((row) => this.#row(row)));
    return make("section", "", make("h2", "", about), all);
  }

  #row({ parts, does }: Row): HTMLElement {
    const keys = parts.map((part) => {
      if ("word" in part) return make("span", "word", part.word);
      if ("fixed" in part) return make("kbd", "fixed", part.fixed);
      return WISHES[part.wish].fixed ? hint(part.wish) : this.#key(part.wish);
    });
    const moves = parts.some((part) => "wish" in part && part.wish === "forward");
    return make("div", "row", make("dt", "", ...keys), moves ? this.#moving : make("dd", "", does));
  }

  #key(wish: Wish): HTMLElement {
    const button = makeButton("key", hint(wish));
    button.addEventListener("click", () => {
      if (this.#question?.wish === wish) this.#stop();
      else this.#askFor({ wish });
    });
    this.#buttons.set(wish, button);
    return button;
  }

  #volume(): HTMLElement {
    const { volume } = this.#use;
    const slider = scale(0, 100, 5);
    slider.setAttribute("aria-label", "Volume");
    const share = make("output");
    const mute = makeButton("mute", "Mute", hint("sound"));
    slider.addEventListener("input", () => {
      volume.change({ volume: slider.valueAsNumber, muted: false });
    });
    mute.addEventListener("click", () => volume.change({ muted: !volume.muted }));
    const row = make("div", "level", slider, share, mute);
    const tell = () => {
      set(slider, volume.volume);
      write(share, `${volume.volume}%`);
      press(mute, volume.muted);
      row.classList.toggle("silent", volume.muted || volume.volume === 0);
    };
    volume.watch(tell);
    tell();
    return row;
  }

  #speed(): HTMLElement {
    const { camera, tryOut } = this.#use;
    const slider = scale(SPEEDS.least, SPEEDS.most, 10);
    slider.setAttribute("aria-label", "Speed of the camera");
    const share = make("output");
    const tell = () => {
      set(slider, camera.speed);
      write(share, `${camera.speed}%`);
    };
    slider.addEventListener("input", () => {
      camera.change({ speed: slider.valueAsNumber });
      tell();
      tryOut(camera.speed);
    });
    tell();
    const all = setting("Speed of the camera", make("div", "level", slider, share));
    all.classList.add("speed");
    return all;
  }
}

function setting(name: string, part: HTMLElement): HTMLElement {
  return make("div", "setting", make("h2", "", name), part);
}

function scale(min: number, max: number, step: number): HTMLInputElement {
  const slider = make("input");
  Object.assign(slider, { type: "range", min, max, step });
  return slider;
}

function set(slider: HTMLInputElement, to: number): void {
  slider.valueAsNumber = to;
  const share = (to - Number(slider.min)) / (Number(slider.max) - Number(slider.min));
  slider.style.setProperty("--h", `${100 * share}%`);
}
