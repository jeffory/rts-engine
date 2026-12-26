import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { keys } from "../keys.ts";
import { CtrlKey } from "./ctrl-key.ts";

let page: EventTarget;
beforeEach(() => {
  page = new EventTarget();
  vi.useFakeTimers({ toFake: ["performance"] });
  vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const NOTHING = {
  code: "",
  key: "",
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  repeat: false,
};
/** Returns whether the browser may do what it usually does with it. */
const happen = (type: string, what: object = {}) =>
  page.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), NOTHING, what));
const down = (what: object = {}) =>
  happen("keydown", { code: "ControlLeft", ctrlKey: true, ...what });
const up = () => happen("keyup", { code: "ControlLeft" });
const pass = (ms: number) => vi.advanceTimersByTime(ms);

function counted(): { ctrl: CtrlKey; taps: () => number } {
  const ctrl = new CtrlKey();
  let taps = 0;
  ctrl.tapped = () => taps++;
  return { ctrl, taps: () => taps };
}

describe("a tap", () => {
  test("is down and up again with nothing between", () => {
    const { taps } = counted();
    down();
    expect(taps()).toBe(0);
    pass(80);
    up();
    expect(taps()).toBe(1);
    up();
    expect(taps()).toBe(1);
  });

  test("may be with the right one", () => {
    const { taps } = counted();
    down({ code: "ControlRight" });
    happen("keyup", { code: "ControlRight" });
    expect(taps()).toBe(1);
  });

  test("is none while something else has the keyboard", () => {
    const { taps } = counted();
    keys.resting = true;
    down();
    up();
    keys.resting = false;
    expect(taps()).toBe(0);
  });

  test("is over soon", () => {
    const { taps } = counted();
    down();
    pass(501);
    up();
    expect(taps()).toBe(0);
  });

  test.each([
    ["another key", "keydown", { code: "KeyA", ctrlKey: true }],
    ["a click", "pointerdown", { ctrlKey: true }],
    ["the wheel", "wheel", { ctrlKey: true }],
    ["another window", "blur", {}],
  ])("is none with %s", (_, type, what) => {
    const { taps } = counted();
    down();
    happen(type, what);
    up();
    expect(taps()).toBe(0);
  });

  test.each(["shiftKey", "altKey", "metaKey"])("is none with %s", (key) => {
    const { taps } = counted();
    down({ [key]: true });
    up();
    expect(taps()).toBe(0);
  });

  test("is one while the camera moves", () => {
    const { taps } = counted();
    happen("keydown", { code: "KeyW" });
    down();
    // The key that moves it was there before, and goes on repeating.
    happen("keydown", { code: "KeyW", ctrlKey: true, repeat: true });
    up();
    expect(taps()).toBe(1);
  });

  test("is not taken for a shortcut with a key that was held before", () => {
    counted();
    const right = { code: "KeyD", ctrlKey: true };
    down();
    expect(happen("keydown", { ...right, repeat: true }), "held").toBe(false);
    expect(happen("keydown", right), "pressed").toBe(true);
    expect(happen("keydown", { ...right, repeat: true }), "held since then").toBe(true);
    up();
    expect(happen("keydown", { code: "KeyD", repeat: true }), "without Ctrl").toBe(true);
  });

  test("is none when Ctrl is held, however often that repeats", () => {
    const { taps } = counted();
    down();
    for (let i = 0; i < 20; i++) {
      pass(40);
      down({ repeat: true });
    }
    up();
    expect(taps()).toBe(0);
  });
});

describe("whether it is down", () => {
  test("goes by the key itself and by every other one", () => {
    const { ctrl } = counted();
    expect(ctrl.held).toBe(false);
    down();
    expect(ctrl.held).toBe(true);
    happen("keydown", { code: "KeyA", ctrlKey: true });
    expect(ctrl.held).toBe(true);
    up();
    expect(ctrl.held).toBe(false);
  });

  test("does not depend on what the browser says about the key itself", () => {
    const { ctrl } = counted();
    down({ ctrlKey: false });
    expect(ctrl.held).toBe(true);
    happen("keyup", { code: "ControlLeft", ctrlKey: true });
    expect(ctrl.held).toBe(false);
  });

  test("ends with the window", () => {
    const { ctrl } = counted();
    down();
    happen("blur");
    expect(ctrl.held).toBe(false);
  });

  test("is noticed later if the browser kept it to itself that it was let go", () => {
    const { ctrl } = counted();
    down();
    happen("pointermove", { ctrlKey: true });
    expect(ctrl.held).toBe(true);
    happen("pointermove");
    expect(ctrl.held).toBe(false);
  });
});
