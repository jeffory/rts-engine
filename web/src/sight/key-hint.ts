/** The name of a key on a button or in a sentence. It changes when the key does. */

import { keys, type Wish } from "../keys.ts";
import { make, write } from "./dom.ts";

/** `small` is for where a single letter fits, and not a word. */
export function hint(wish: Wish, size?: "small"): HTMLElement {
  const made = make("kbd");
  made.dataset.wish = wish;
  if (size) made.dataset.size = size;
  tell(made);
  return made;
}

function tell(hint: HTMLElement): void {
  const { wish, size } = hint.dataset as { wish: Wish; size?: "small" };
  const [name, sign] = [keys.label(wish), keys.sign(wish)];
  write(hint, size ? sign : name);
  // Such as a full stop, which would look like dust.
  hint.classList.toggle("speck", size !== undefined && sign !== name);
}

/** Call it once. From then on all hints on the page follow the keys. */
export function followKeys(page: Document): void {
  keys.watch(() => {
    for (const hint of page.querySelectorAll<HTMLElement>("kbd[data-wish]")) tell(hint);
  });
}
