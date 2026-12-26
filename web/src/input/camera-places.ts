/** Views of the battlefield that the player has saved, and the way to the post. */

import { keys, type Press } from "../keys.ts";
import type { CameraPose, CameraRig } from "../render/camera.ts";
import type { Place } from "../works.ts";

const VIEWS = ["view1", "view2", "view3"] as const;
export type Saved = (typeof VIEWS)[number];

export function placeKey(
  event: Press & Pick<KeyboardEvent, "shiftKey">,
): { save: Saved } | { go: Saved } | "post" | undefined {
  const wish = keys.wish(event);
  if (wish === "post") return wish;
  const view = VIEWS.find((view) => view === wish);
  return view && (event.shiftKey ? { save: view } : { go: view });
}

export interface PlacesUse {
  rig: Pick<CameraRig, "goal" | "glide" | "glideTo">;
  /** What has to be held, if there is anything. */
  post(): Place | undefined;
  say(words: string): void;
  refused(): void;
}

export class CameraPlaces {
  readonly saved = new Map<Saved, CameraPose>();
  readonly #use: PlacesUse;

  constructor(use: PlacesUse) {
    this.#use = use;
    addEventListener("keydown", (event) => {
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

  #save(view: Saved): void {
    this.saved.set(view, this.#use.rig.goal);
    this.#use.say(`View saved on the key ${keys.label(view)}`);
  }

  #go(view: Saved): void {
    const pose = this.saved.get(view);
    if (pose) this.#use.rig.glideTo(pose);
    else {
      this.#use.say(`Shift and ${keys.label(view)} saves this view`);
      this.#use.refused();
    }
  }

  #toPost(): void {
    const post = this.#use.post();
    if (post) this.#use.rig.glide(post.x, post.z);
    else this.#use.refused();
  }
}
