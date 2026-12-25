/**
 * How loud the player wants it. Whatever shows it on the page watches this and
 * changes it. The browser remembers it.
 */

export interface Setting {
  /** From 0 to 100. */
  volume: number;
  muted: boolean;
}

const KEY = "sound";
const USUAL: Setting = { volume: 70, muted: false };

export class Volume implements Readonly<Setting> {
  readonly #storage: Pick<Storage, "getItem" | "setItem">;
  readonly #watching: (() => void)[] = [];
  #setting: Setting;

  constructor(storage: Pick<Storage, "getItem" | "setItem">) {
    this.#storage = storage;
    this.#setting = read(storage);
  }

  get volume(): number {
    return this.#setting.volume;
  }

  get muted(): boolean {
    return this.#setting.muted;
  }

  change(change: Partial<Setting>): void {
    const { volume, muted } = { ...this.#setting, ...change };
    this.#setting = { volume: Math.min(100, Math.max(0, volume)), muted };
    try {
      this.#storage.setItem(KEY, JSON.stringify(this.#setting));
    } catch {
      // Private windows may refuse. The setting then lasts as long as the page.
    }
    for (const tell of this.#watching) tell();
  }

  /** `tell` is called after every change. */
  watch(tell: () => void): void {
    this.#watching.push(tell);
  }
}

function read(storage: Pick<Storage, "getItem">): Setting {
  try {
    const kept: unknown = JSON.parse(storage.getItem(KEY) ?? "");
    const { volume, muted } = (kept ?? {}) as Partial<Record<keyof Setting, unknown>>;
    const known = typeof volume === "number" && volume >= 0 && volume <= 100;
    return { volume: known ? volume : USUAL.volume, muted: muted === true };
  } catch {
    return USUAL;
  }
}
