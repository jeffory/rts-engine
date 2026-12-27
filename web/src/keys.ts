/**
 * Which key does what. Whatever listens to keys or names one on the page asks
 * here, because the player can change them.
 *
 * Something new needs an entry in `WISHES` and a line in `sight/key-list.ts`.
 */

import { keep, recall, type Shelf, shelf } from "./kept.ts";
import { type Key, keyOf, nameOf, signOf, whyNot } from "./keys/key.ts";

interface About {
  /** What the player is told that it is. */
  name: string;
  /** Unless the player has chosen another one. */
  key: Key;
  /** Does it too, as long as it is not chosen for something else. */
  also?: readonly Key[];
  /** Always this key. */
  fixed?: true;
}

/** What the player can wish for with a key. */
const TABLE = {
  forward: { name: "Camera forward", key: "KeyW", also: ["ArrowUp"] },
  left: { name: "Camera left", key: "KeyA", also: ["ArrowLeft"] },
  back: { name: "Camera back", key: "KeyS", also: ["ArrowDown"] },
  right: { name: "Camera right", key: "KeyD", also: ["ArrowRight"] },
  turnLeft: { name: "Turn left", key: "KeyQ" },
  turnRight: { name: "Turn right", key: "KeyE" },
  alert: { name: "To the last alert", key: "KeyC" },
  // These four are side by side. They have the same letters on them in all
  // countries, and they are on every keyboard, which the F keys and Home are not.
  view1: { name: "First saved view", key: "KeyU" },
  view2: { name: "Second saved view", key: "KeyI" },
  view3: { name: "Third saved view", key: "KeyO" },
  post: { name: "To the post", key: "KeyP" },
  attack: { name: "Attack-move", key: "KeyF" },
  patrol: { name: "Patrol", key: "KeyJ" },
  guard: { name: "Guard a unit", key: "KeyN" },
  fire: { name: "Fire or grenade at a place", key: "KeyZ" },
  smoke: { name: "Lay smoke", key: "KeyR" },
  stop: { name: "Stop", key: "KeyX" },
  fallBack: { name: "Fall back", key: "KeyY" },
  range: { name: "Show how far they shoot", key: "KeyV" },
  health: { name: "Show everybody’s health", key: "KeyH" },
  army: { name: "All who fight", key: "KeyG" },
  kind: { name: "One kind of those selected", key: "Tab" },
  idle: { name: "Idle engineers", key: "Period" },
  trench: { name: "Plan a trench", key: "KeyT" },
  dig: { name: "Dig the trench", key: "Enter" },
  // Named after the only building that there once was, because browsers remember that.
  bunker: { name: "Build", key: "KeyB" },
  giveUp: { name: "Give work up", key: "Delete", also: ["Backspace"] },
  pause: { name: "Pause", key: "Space" },
  slower: { name: "Slower", key: "-" },
  faster: { name: "Faster", key: "+" },
  sound: { name: "Sound on or off", key: "KeyM" },
  settings: { name: "Settings and keys", key: "KeyK" },
  groups: { name: "List of groups", key: "Control", fixed: true },
  away: { name: "One step back", key: "Escape", fixed: true },
} satisfies Record<string, About>;

export type Wish = keyof typeof TABLE;
export const WISHES: Readonly<Record<Wish, About>> = TABLE;
const ALL = Object.keys(WISHES) as Wish[];

/** Keys of the menu and of the end of a battle, where all others rest. They stay as they are. */
export const IN_MENU = { again: "KeyR", leave: "KeyL" } as const satisfies Record<string, Key>;

export type Press = Pick<
  KeyboardEvent,
  "code" | "key" | "ctrlKey" | "altKey" | "metaKey" | "target"
>;

const [KEPT, PRINTED] = ["keys", "printed"];

export class Keys {
  /** While something else has the keyboard, none does anything in the battle. */
  resting = false;
  readonly #shelf: Shelf;
  readonly #watching: (() => void)[] = [];
  #keys: ReadonlyMap<Wish, Key>;
  #before: ReadonlyMap<Wish, Key> | undefined;
  /** What is printed on the keys, as far as anybody has said it. */
  #printed: ReadonlyMap<Key, string>;
  /** Whether the browser knows it. Otherwise it is learned from what is pressed. */
  #told = false;

  constructor(from: Shelf) {
    this.#shelf = from;
    this.#keys = settle(recall(from, KEPT));
    this.#printed = new Map(
      [...recall(from, PRINTED)].filter(
        (entry): entry is [Key, string] =>
          typeof entry[1] === "string" && [...entry[1]].length === 1,
      ),
    );
  }

  /** What the player wants with a key that went down. */
  wish(press: Press): Wish | undefined {
    if (this.#isElsewhere(press) || press.ctrlKey || press.altKey || press.metaKey)
      return undefined;
    // Whoever has walked to a button presses it with Enter, and walks on with Tab.
    if (press.code === "Enter" || press.code === "Tab") {
      if ((press.target as Element | null)?.closest?.("button, a")) return undefined;
    }
    return this.released(press);
  }

  /** Which key went down, for something that goes only by where that is. */
  at(press: Press): Key | undefined {
    if (this.#isElsewhere(press) || press.ctrlKey || press.altKey || press.metaKey)
      return undefined;
    return keyOf(press);
  }

  /** What the player wanted with a key that is let go, whatever else is held or going on meanwhile. */
  released(press: Pick<KeyboardEvent, "code" | "key">): Wish | undefined {
    return this.holder(keyOf(press));
  }

  /** Which group a key that went down is for. Ctrl and Shift save it, so they may be down. */
  group(press: Press): number | undefined {
    if (this.#isElsewhere(press)) return undefined;
    const digit = /^Digit([1-9])$/.exec(press.code)?.[1];
    return digit === undefined ? undefined : Number(digit);
  }

  of(wish: Wish): Key {
    return this.#keys.get(wish) ?? WISHES[wish].key;
  }

  /** What a key is for. */
  holder(key: Key): Wish | undefined {
    return (
      ALL.find((wish) => this.of(wish) === key) ??
      ALL.find((wish) => WISHES[wish].also?.includes(key))
    );
  }

  /** What the key for something is called. */
  label(wish: Wish): string {
    return this.name(this.of(wish));
  }

  /** The same where there is room for a single letter. */
  sign(wish: Wish): string {
    return this.letter(this.of(wish));
  }

  /** What any key is called. */
  name(key: Key): string {
    return nameOf(key, this.#printed);
  }

  /** And where there is room for a single letter. */
  letter(key: Key): string {
    return signOf(key, this.#printed);
  }

  /** Those that are not on their usual key. */
  get changed(): Wish[] {
    return ALL.filter((wish) => this.of(wish) !== WISHES[wish].key);
  }

  /** Whatever had that key gets the one that becomes free. */
  give(wish: Wish, key: Key): void {
    if (WISHES[wish].fixed) return;
    const holder = ALL.find((other) => this.of(other) === key);
    const swapped: [Wish, Key][] = holder ? [[holder, this.of(wish)]] : [];
    this.#change(new Map([...this.#keys, ...swapped, [wish, key]]));
  }

  /** Back to the usual ones. */
  reset(): void {
    this.#change(settle(new Map()));
  }

  /** Takes the last change back. */
  undo(): void {
    if (this.#before) this.#change(this.#before);
  }

  /** `tell` is called whenever a key does something else or is called something else. */
  watch(tell: () => void): void {
    this.#watching.push(tell);
  }

  /** Finds out what is printed on this keyboard. Only some browsers can say it. */
  async ask(): Promise<void> {
    addEventListener("keydown", (event) => this.learn(event), { capture: true });
    const { keyboard } = navigator as {
      keyboard?: { getLayoutMap?(): Promise<Iterable<[string, string]>> };
    };
    try {
      const layout = await keyboard?.getLayoutMap?.();
      if (layout) this.printed(new Map(layout));
    } catch {
      // Not allowed here. Then there is only what gets pressed.
    }
  }

  printed(layout: ReadonlyMap<Key, string>): void {
    this.#told = true;
    this.#printed = layout;
    this.#tell();
  }

  learn({ code, key, shiftKey, ctrlKey, altKey, metaKey }: KeyboardEvent): void {
    if (this.#told || key.length !== 1 || key === " ") return;
    if (shiftKey || ctrlKey || altKey || metaKey || this.#printed.get(code) === key) return;
    this.#printed = new Map([...this.#printed, [code, key]]);
    keep(this.#shelf, PRINTED, Object.fromEntries(this.#printed));
    this.#tell();
  }

  /** Something is being typed or chosen, or the battle does not have the keyboard. */
  #isElsewhere({ target, code }: Press): boolean {
    const { tagName, type } = (target ?? {}) as Partial<HTMLInputElement>;
    // These move a slider, and nothing else does.
    if (type === "range") return this.resting || code.startsWith("Arrow");
    return this.resting || tagName === "INPUT" || tagName === "SELECT";
  }

  #change(to: ReadonlyMap<Wish, Key>): void {
    this.#before = this.#keys;
    this.#keys = to;
    keep(this.#shelf, KEPT, Object.fromEntries(this.changed.map((wish) => [wish, this.of(wish)])));
    this.#tell();
  }

  #tell(): void {
    for (const tell of this.#watching) tell();
  }
}

/** Every wish with a key of its own, as close as possible to what was chosen. */
function settle(chosen: ReadonlyMap<string, unknown>): Map<Wish, Key> {
  const taken = new Map<Key, Wish>();
  for (const wish of ALL) {
    const key = chosen.get(wish);
    if (WISHES[wish].fixed || !isKey(key) || taken.has(key)) continue;
    const free = { ctrlKey: false, altKey: false, metaKey: false };
    if (!whyNot({ code: key, ...free })) taken.set(key, wish);
  }
  const keys = new Map([...taken].map(([key, wish]) => [wish, key]));
  for (const wish of ALL) {
    if (keys.has(wish)) continue;
    // Somebody else may have been given the usual one. Theirs is free then.
    let { key } = WISHES[wish];
    for (let by = taken.get(key); by; by = taken.get(key)) ({ key } = WISHES[by]);
    keys.set(wish, key);
  }
  return keys;
}

const isKey = (key: unknown): key is Key =>
  typeof key === "string" && /^([A-Z][a-z]\w*|[+-])$/.test(key);

export const keys = new Keys(shelf());
