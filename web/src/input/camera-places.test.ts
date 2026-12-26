import { expect, test } from "vitest";
import { placeKey } from "./camera-places.ts";

const key = (code: string, mod: Partial<KeyboardEvent> = {}) =>
  placeKey({
    code,
    key: "",
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    target: null,
    ...mod,
  });

test("three letters save views and go back to them, and one goes to the post", () => {
  expect(key("KeyU")).toEqual({ go: "view1" });
  expect(key("KeyI", { shiftKey: true })).toEqual({ save: "view2" });
  expect(key("KeyP")).toBe("post");
  expect(key("KeyY")).toBeUndefined();
});

test("browsers keep what is theirs", () => {
  expect(key("KeyU", { ctrlKey: true })).toBeUndefined();
  expect(key("KeyP", { metaKey: true })).toBeUndefined();
  expect(key("KeyO", { altKey: true, shiftKey: true })).toBeUndefined();
});
