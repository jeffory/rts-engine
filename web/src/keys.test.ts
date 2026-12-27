import { beforeEach, describe, expect, test } from "vitest";
import { Keys, WISHES, type Wish } from "./keys.ts";

/** As much of the browser's memory as is used. */
class Shelf {
  readonly all = new Map<string, string>();
  getItem(name: string): string | null {
    return this.all.get(name) ?? null;
  }
  setItem(name: string, text: string): void {
    this.all.set(name, text);
  }
}

const event = (code: string, more: Partial<KeyboardEvent> | { target: object } = {}) =>
  ({
    code,
    key: "",
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    target: null,
    ...more,
  }) as KeyboardEvent;

const NAMES = Object.keys(WISHES) as Wish[];

let shelf: Shelf;
let keys: Keys;
beforeEach(() => {
  shelf = new Shelf();
  keys = new Keys(shelf);
});

describe("which key does what", () => {
  test("no two things have the same key or the same name", () => {
    const own = NAMES.flatMap((wish) => [WISHES[wish].key, ...(WISHES[wish].also ?? [])]);
    expect(new Set(own).size).toBe(own.length);
    expect(new Set(NAMES.map((wish) => WISHES[wish].name)).size).toBe(NAMES.length);
  });

  test("goes by the place on the keyboard", () => {
    expect(keys.wish(event("KeyF", { key: "u" }))).toBe("attack");
    expect(keys.wish(event("KeyF", { key: "F", shiftKey: true }))).toBe("attack");
    expect(keys.wish(event("Period"))).toBe("idle");
    expect(keys.wish(event("Escape"))).toBe("away");
    expect(keys.wish(event("KeyR"))).toBe("smoke");
    expect(keys.wish(event("KeyL"))).toBeUndefined();
  });

  test("goes by what is written for plus and minus", () => {
    expect(keys.wish(event("Slash", { key: "-" }))).toBe("slower");
    expect(keys.wish(event("BracketRight", { key: "+" }))).toBe("faster");
    expect(keys.wish(event("Equal", { key: "=" }))).toBe("faster");
    expect(keys.wish(event("Digit1", { key: "+", shiftKey: true }))).toBeUndefined();
  });

  test("knows a second key for some", () => {
    expect(keys.wish(event("ArrowUp"))).toBe("forward");
    expect(keys.wish(event("Backspace"))).toBe("giveUp");
  });

  test("leaves the keys of the browser alone", () => {
    for (const held of ["ctrlKey", "altKey", "metaKey"]) {
      expect(keys.wish(event("KeyF", { [held]: true })), held).toBeUndefined();
    }
    // It may have gone down before the other one did.
    expect(keys.released(event("KeyV", { ctrlKey: true }))).toBe("range");
  });

  test("does nothing while something is typed or chosen", () => {
    for (const tagName of ["INPUT", "SELECT"]) {
      expect(keys.wish(event("KeyF", { target: { tagName } })), tagName).toBeUndefined();
      expect(keys.group(event("Digit1", { target: { tagName } })), tagName).toBeUndefined();
    }
    const target = { tagName: "INPUT", type: "range" };
    expect(keys.wish(event("ArrowLeft", { target })), "moves the slider").toBeUndefined();
    expect(keys.wish(event("KeyM", { target }))).toBe("sound");
  });

  test("leaves Enter and Tab to the button that has the focus", () => {
    const target = { closest: () => ({}) };
    expect(keys.wish(event("Enter", { target }))).toBeUndefined();
    expect(keys.wish(event("Tab", { target }))).toBeUndefined();
    expect(keys.wish(event("Space", { target, key: " " }))).toBe("pause");
    expect(keys.wish(event("Enter"))).toBe("dig");
  });

  test("does nothing while they rest", () => {
    keys.resting = true;
    expect(keys.wish(event("KeyF"))).toBeUndefined();
    expect(keys.group(event("Digit1"))).toBeUndefined();
    keys.resting = false;
    expect(keys.wish(event("KeyF"))).toBe("attack");
  });

  test("counts the groups", () => {
    expect(keys.group(event("Digit1"))).toBe(1);
    expect(keys.group(event("Digit9", { ctrlKey: true }))).toBe(9);
    expect(keys.group(event("Digit0"))).toBeUndefined();
    expect(keys.group(event("Numpad1"))).toBeUndefined();
  });
});

describe("changing a key", () => {
  test("gives something another key, and the old one does nothing", () => {
    keys.give("attack", "Semicolon");
    expect(keys.wish(event("Semicolon"))).toBe("attack");
    expect(keys.wish(event("KeyF"))).toBeUndefined();
    expect(keys.changed).toEqual(["attack"]);
  });

  test("swaps the two if it is taken, so that everything keeps a key", () => {
    keys.give("attack", "KeyX");
    expect(keys.wish(event("KeyX"))).toBe("attack");
    expect(keys.wish(event("KeyF"))).toBe("stop");
    expect(keys.changed).toEqual(["attack", "stop"]);
  });

  test("a second key gives way, but only while it is used for something else", () => {
    keys.give("stop", "Backspace");
    expect(keys.wish(event("Backspace"))).toBe("stop");
    expect(keys.wish(event("Delete"))).toBe("giveUp");
    keys.reset();
    expect(keys.wish(event("Backspace"))).toBe("giveUp");
  });

  test("takes the last change back", () => {
    keys.give("attack", "Semicolon");
    keys.give("attack", "KeyX");
    keys.undo();
    expect(keys.of("attack")).toBe("Semicolon");
    expect(keys.of("stop")).toBe("KeyX");
    keys.reset();
    expect(keys.changed).toEqual([]);
    keys.undo();
    expect(keys.of("attack"), "after going back to the original keys").toBe("Semicolon");
  });

  test("some cannot be changed", () => {
    keys.give("away", "Semicolon");
    expect(keys.of("away")).toBe("Escape");
    expect(keys.changed).toEqual([]);
  });

  test("tells whoever shows them", () => {
    let told = 0;
    keys.watch(() => told++);
    keys.give("attack", "Semicolon");
    keys.undo();
    keys.reset();
    expect(told).toBe(3);
  });
});

describe("remembering the keys", () => {
  const kept = (wishes: unknown) => {
    shelf.setItem("keys", typeof wishes === "string" ? wishes : JSON.stringify(wishes));
    return new Keys(shelf);
  };
  /** Whatever happened, everything has a key, and no two have the same. */
  const sound = (some: Keys) => {
    const own = NAMES.map((wish) => some.of(wish));
    expect(new Set(own).size).toBe(NAMES.length);
    for (const wish of NAMES) expect(some.holder(some.of(wish))).toBe(wish);
  };

  test("lasts, and only what was changed is kept", () => {
    keys.give("attack", "Semicolon");
    expect(JSON.parse(shelf.getItem("keys") ?? "")).toEqual({ attack: "Semicolon" });
    expect(new Keys(shelf).of("attack")).toBe("Semicolon");
    expect(new Keys(shelf).of("stop")).toBe("KeyX");
  });

  test("starts with the usual ones if there is nothing but nonsense", () => {
    const usual = NAMES.map((wish) => keys.of(wish));
    for (const nonsense of ["", "{", "null", "7", '"Semicolon"', "[]", '["Semicolon"]', "{}"]) {
      const some = kept(nonsense);
      expect(
        NAMES.map((wish) => some.of(wish)),
        nonsense,
      ).toEqual(usual);
    }
  });

  test("leaves out what does not exist or cannot be", () => {
    const some = kept({
      fly: "Semicolon",
      toString: "KeyL",
      attack: 7,
      stop: null,
      army: "Digit1",
      trench: "ControlLeft",
      bunker: "",
      sound: "Escape",
      idle: "F",
      away: "Semicolon",
      health: "Semicolon",
    });
    expect(some.changed).toEqual(["health"]);
    sound(some);
  });

  test("never gives two of them the same key", () => {
    const some = kept({ attack: "Semicolon", stop: "Semicolon", army: "KeyT" });
    expect(some.of("attack")).toBe("Semicolon");
    expect(some.of("army")).toBe("KeyT");
    // A plan for a trench may be younger than that choice. It gets what became free.
    expect(some.of("trench")).toBe("KeyG");
    sound(some);
    sound(kept({ attack: "KeyX", stop: "KeyT" }));
    sound(kept({ attack: "KeyX", stop: "KeyF" }));
  });

  test("orders that are new get a key even if theirs was given away before", () => {
    const some = kept({ attack: "KeyJ", sound: "KeyN" });
    expect([some.of("attack"), some.of("sound")]).toEqual(["KeyJ", "KeyN"]);
    // They get what became free.
    expect([some.of("patrol"), some.of("guard")]).toEqual(["KeyF", "KeyM"]);
    expect(some.wish(event("KeyF"))).toBe("patrol");
    expect(some.wish(event("KeyM"))).toBe("guard");
    sound(some);
    // One of the two was not free any more either.
    const more = kept({ attack: "KeyJ", stop: "KeyF", sound: "KeyN", range: "KeyM" });
    expect([more.of("patrol"), more.of("guard")]).toEqual(["KeyX", "KeyV"]);
    sound(more);
  });

  test("whatever has J and N, everything has a key of its own", () => {
    const free = NAMES.filter((wish) => !WISHES[wish].fixed);
    for (const [first, second] of free.flatMap((a) => free.map((b) => [a, b] as const))) {
      if (first === second) continue;
      const some = kept({ [first]: "KeyJ", [second]: "KeyN" });
      expect([some.of(first), some.of(second)]).toEqual(["KeyJ", "KeyN"]);
      sound(some);
    }
  });

  test("works without a memory", () => {
    const refuse = () => {
      throw new Error("not allowed");
    };
    const some = new Keys({ getItem: refuse, setItem: refuse });
    some.give("attack", "Semicolon");
    expect(some.of("attack")).toBe("Semicolon");
  });
});

describe("what a key is called", () => {
  test("is what is printed on it", () => {
    expect(keys.label("attack")).toBe("F");
    expect(keys.label("pause")).toBe("Space");
    expect(keys.label("away")).toBe("Esc");
    expect(keys.label("slower")).toBe("−");
    expect(keys.label("giveUp")).toBe("Delete");
  });

  test("a speck gets a word, except where there is no room for one", () => {
    expect(keys.label("idle")).toBe("Full stop");
    expect(keys.sign("idle")).toBe(".");
    expect(keys.sign("attack")).toBe("F");
    expect([keys.name("Comma"), keys.letter("Comma")]).toEqual(["Comma", ","]);
  });

  test("follows the layout as soon as the browser says it", () => {
    let told = 0;
    keys.watch(() => told++);
    keys.printed(
      new Map([
        ["KeyZ", "y"],
        ["KeyF", "f"],
        ["Quote", "ß"],
      ]),
    );
    expect(told).toBe(1);
    expect(keys.label("fire")).toBe("Y");
    keys.give("fire", "Quote");
    // Two letters if it is made large.
    expect(keys.label("fire")).toBe("ß");
  });

  test("is learned from the keys that are pressed if the browser does not say it", () => {
    let told = 0;
    keys.watch(() => told++);
    keys.learn(event("KeyZ", { key: "Z", shiftKey: true }));
    keys.learn(event("Space", { key: " " }));
    keys.learn(event("KeyZ", { key: "Dead" }));
    expect(told).toBe(0);
    keys.learn(event("KeyZ", { key: "y" }));
    keys.learn(event("KeyZ", { key: "y" }));
    expect(told).toBe(1);
    expect(keys.label("fire")).toBe("Y");
    expect(new Keys(shelf).label("fire")).toBe("Y");
    shelf.setItem("printed", '{"KeyZ":7,"KeyF":"<b>"}');
    expect(new Keys(shelf).label("fire")).toBe("Z");
    expect(new Keys(shelf).label("attack")).toBe("F");
  });
});
