/** One key: which one it is, what is printed on it, and whether it can be chosen. */

/**
 * A place on the keyboard, as in `KeyboardEvent.code`. Plus and minus are "+" and
 * "-" instead, because they go by what is written on them (see decisions.md).
 */
export type Key = string;

export function keyOf({ code, key }: Pick<KeyboardEvent, "code" | "key">): Key {
  // On some keyboards they are above a digit, and digits are groups.
  if (!code.startsWith("Digit")) {
    if (key === "+" || key === "=") return "+";
    if (key === "-") return "-";
  }
  // There are two of each, and nobody cares which.
  return code.replace(/^(Control|Shift)(Left|Right)$/, "$1");
}

/** Why a key cannot be chosen for anything. Nothing if it can. */
export function whyNot({
  code,
  ctrlKey,
  altKey,
  metaKey,
}: Pick<KeyboardEvent, "code" | "ctrlKey" | "altKey" | "metaKey">): string | undefined {
  if (/^(Control|Alt|ContextMenu)/.test(code) || ctrlKey || altKey) {
    return "Ctrl and Alt belong to the browser. Ctrl with W would close the page.";
  }
  if (/^(Meta|OS)/.test(code) || metaKey) return "That one belongs to the computer.";
  if (/^Digit[1-9]$/.test(code)) return "1 to 9 are always the groups.";
  if (code.startsWith("Shift")) return "Shift always adds to a selection or to orders.";
  if (code.startsWith("Arrow")) return "The arrow keys always move the camera.";
  if (code === "Escape") return "Esc always leads one step back.";
  if (/^F\d+$/.test(code)) return "The F keys belong to the browser and the computer.";
  if (code === "" || /Lock$|^PrintScreen|^Fn|^(Audio|Media|Browser|Launch)/.test(code)) {
    return "The browser does not say reliably when that key is held.";
  }
  return undefined;
}

/** What an English keyboard has there, or what everybody calls it. */
const USUAL: Readonly<Record<Key, string>> = {
  "-": "−",
  Escape: "Esc",
  Control: "Ctrl",
  Minus: "−",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Backslash: "\\",
  IntlBackslash: "<",
  Comma: ",",
  Period: ".",
  Slash: "/",
  PageUp: "Page up",
  PageDown: "Page down",
  NumpadEnter: "Num Enter",
  NumpadDecimal: "Num .",
  NumpadMultiply: "Num *",
  NumpadDivide: "Num /",
};
/** Alone these look like dust. */
const SPECKS: Readonly<Record<string, string>> = {
  ".": "Full stop",
  ",": "Comma",
  "'": "Apostrophe",
};

/** What to call a key where there is room for a single letter. */
export function signOf(key: Key, printed: ReadonlyMap<Key, string>): string {
  const letter = printed.get(key);
  // Some letters become two when they are made large.
  if (letter) return letter.toUpperCase().length === 1 ? letter.toUpperCase() : letter;
  return USUAL[key] ?? key.replace(/^Key|^Digit|^Intl/, "").replace(/^Numpad/, "Num ");
}

/** The same in a sentence or a list. */
export function nameOf(key: Key, printed: ReadonlyMap<Key, string>): string {
  const sign = signOf(key, printed);
  return SPECKS[sign] ?? sign;
}
