/**
 * Views of the battlefield that the player has saved, and the way to the post.
 *
 * The four keys are side by side. They have the same letters on them in all
 * countries, no browser wants them, and they are on every keyboard, which the F
 * keys and Home are not.
 */

import type { CameraPose, CameraRig } from "../render/camera.ts";
import type { Place } from "../works.ts";

const LETTERS = ["U", "I", "O"] as const;
export type Letter = (typeof LETTERS)[number];

type Wish = { save: Letter } | { go: Letter } | "post";

export function placeKey({
  code,
  shiftKey,
  ctrlKey,
  altKey,
  metaKey,
}: Pick<KeyboardEvent, "code" | "shiftKey" | "ctrlKey" | "altKey" | "metaKey">): Wish | undefined {
  if (ctrlKey || altKey || metaKey) return undefined;
  if (code === "KeyP") return "post";
  const letter = LETTERS.find((letter) => code === `Key${letter}`);
  if (!letter) return undefined;
  return shiftKey ? { save: letter } : { go: letter };
}

export interface PlacesUse {
  rig: Pick<CameraRig, "goal" | "glide" | "glideTo">;
  /** What has to be held, if there is anything. */
  post(): Place | undefined;
  say(words: string): void;
  refused(): void;
}

export class CameraPlaces {
  readonly saved = new Map<Letter, CameraPose>();
  readonly #use: PlacesUse;

  constructor(use: PlacesUse) {
    this.#use = use;
    addEventListener("keydown", (event) => {
      const { target } = event;
      if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) return;
      const wish = event.repeat ? undefined : placeKey(event);
      if (wish === "post") this.#toPost();
      else if (wish && "save" in wish) this.#save(wish.save);
      else if (wish) this.#go(wish.go);
    });
  }

  /** For a new battle. */
  clear(): void {
    this.saved.clear();
  }

  #save(letter: Letter): void {
    this.saved.set(letter, this.#use.rig.goal);
    this.#use.say(`View saved on the key ${letter}`);
  }

  #go(letter: Letter): void {
    const view = this.saved.get(letter);
    if (view) this.#use.rig.glideTo(view);
    else {
      this.#use.say(`Shift and ${letter} saves this view`);
      this.#use.refused();
    }
  }

  #toPost(): void {
    const post = this.#use.post();
    if (post) this.#use.rig.glide(post.x, post.z);
    else this.#use.refused();
  }
}
