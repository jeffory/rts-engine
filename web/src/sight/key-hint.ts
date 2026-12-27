/** The name of a key on a button or in a sentence. It changes when the key does. */

import type { Key } from "../keys/key.ts";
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

/** The same for a key that always does the same. */
export function hintAt(key: Key, size?: "small"): HTMLElement {
  const made = make("kbd");
  made.dataset.key = key;
  if (size) made.dataset.size = size;
  tell(made);
  return made;
}

function tell(hint: HTMLElement): void {
  const { wish, key = "", size } = hint.dataset as { wish?: Wish; key?: Key; size?: "small" };
  const which = wish ? keys.of(wish) : key;
  const [name, sign] = [keys.name(which), keys.letter(which)];
  write(hint, size ? sign : name);
  // Such as a full stop, which would look like dust.
  hint.classList.toggle("speck", size !== undefined && sign !== name);
}

/** Call it once. From then on all hints on the page follow the keys. */
export function followKeys(page: Document): void {
  keys.watch(() => {
    for (const hint of page.querySelectorAll<HTMLElement>("kbd[data-wish], kbd[data-key]")) {
      tell(hint);
    }
  });
}
