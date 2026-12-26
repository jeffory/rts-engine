import { describe, expect, test } from "vitest";
import { whyNot } from "./key.ts";

const press = (code: string, more: Partial<KeyboardEvent> = {}) =>
  whyNot({ code, ctrlKey: false, altKey: false, metaKey: false, ...more });

describe("which keys can be chosen", () => {
  test("most of them can", () => {
    for (const code of ["KeyJ", "Space", "Tab", "Enter", "Digit0", "Numpad1", "Semicolon", "+"]) {
      expect(press(code), code).toBeUndefined();
    }
  });

  test("says why some cannot", () => {
    expect(press("ControlLeft")).toContain("browser");
    expect(press("KeyJ", { ctrlKey: true })).toContain("browser");
    expect(press("KeyJ", { metaKey: true })).toContain("computer");
    expect(press("Digit4")).toContain("groups");
    expect(press("ShiftRight")).toContain("Shift");
    expect(press("ArrowUp")).toContain("arrow");
    expect(press("Escape")).toContain("Esc");
    expect(press("F5")).toContain("browser");
    for (const code of ["", "CapsLock", "AudioVolumeUp", "Fn"]) {
      expect(press(code), code).toContain("reliably");
    }
  });
});
