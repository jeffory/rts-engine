import { describe, expect, test } from "vitest";
import { nextSpeed, paceKey, SPEEDS } from "./pace.ts";

const key = (key: string, code: string, more = {}) =>
  paceKey({ key, code, ctrlKey: false, altKey: false, metaKey: false, target: null, ...more });

describe("how fast a battle goes", () => {
  test("goes through a few steps and no further", () => {
    expect(SPEEDS).toContain(1);
    expect(nextSpeed(1, 1)).toBe(2);
    expect(nextSpeed(1, -1)).toBe(0.5);
    expect(nextSpeed(0.5, -1)).toBe(0.5);
    const fastest = SPEEDS.at(-1) ?? 0;
    expect(nextSpeed(fastest, 1)).toBe(fastest);
  });

  test("finds a step from any speed", () => {
    expect(nextSpeed(100, -1)).toBe(SPEEDS.at(-1));
    expect(nextSpeed(1.5, 1)).toBe(2);
    expect(nextSpeed(1.5, -1)).toBe(1);
  });

  test("has the same keys on every keyboard", () => {
    expect(key(" ", "Space")).toBe("pause");
    expect(key("=", "Equal")).toBe("faster");
    expect(key("+", "Equal", { shiftKey: true })).toBe("faster");
    expect(key("+", "BracketRight")).toBe("faster");
    expect(key("+", "NumpadAdd")).toBe("faster");
    expect(key("-", "Minus")).toBe("slower");
    expect(key("-", "Slash")).toBe("slower");
  });

  test("leaves the groups and the keys of the browser alone", () => {
    // Shift and 1 on a Swiss keyboard, which saves the first group.
    expect(key("+", "Digit1", { shiftKey: true })).toBeUndefined();
    expect(key("+", "Equal", { ctrlKey: true })).toBeUndefined();
    expect(key("-", "Minus", { metaKey: true })).toBeUndefined();
    expect(key(" ", "Space", { altKey: true })).toBeUndefined();
    expect(key("w", "KeyW")).toBeUndefined();
  });
});
