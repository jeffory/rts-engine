import { expect, test } from "vitest";
import { placeKey } from "./camera-places.ts";

const key = (code: string, mod: Partial<KeyboardEvent> = {}) =>
  placeKey({ code, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...mod });

test("three letters save views and go back to them, and one goes to the post", () => {
  expect(key("KeyU")).toEqual({ go: "U" });
  expect(key("KeyI", { shiftKey: true })).toEqual({ save: "I" });
  expect(key("KeyP")).toBe("post");
  expect(key("KeyY")).toBeUndefined();
});

test("browsers keep what is theirs", () => {
  expect(key("KeyU", { ctrlKey: true })).toBeUndefined();
  expect(key("KeyP", { metaKey: true })).toBeUndefined();
  expect(key("KeyO", { altKey: true, shiftKey: true })).toBeUndefined();
});
