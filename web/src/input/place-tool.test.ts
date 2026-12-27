import { beforeEach, describe, expect, test } from "vitest";
import { PlaceTool } from "./place-tool.ts";

/** A flat map seen straight from above, where ten pixels are a metre. It ends at 100 metres. */
function battlefield() {
  const view = Object.assign(new EventTarget(), {
    classList: { add: () => {}, remove: () => {} },
  });
  const state = { now: 0, reached: 0 };
  const chosen: unknown[] = [];
  const tool = new PlaceTool(view as unknown as HTMLElement, {
    groundAt: (x, y) => (x > 1000 ? undefined : { x: x / 10, z: y / 10 }),
    choose: (at) => chosen.push(at),
  });
  // Whoever else listens to the button, such as what selects units.
  view.addEventListener("pointerdown", () => state.reached++);
  const mouse = (type: string, x: number, y: number, after = 1000, button = 0) => {
    state.now += after;
    const event = Object.assign(new Event(type), { button, clientX: x, clientY: y });
    Object.defineProperty(event, "timeStamp", { value: state.now });
    view.dispatchEvent(event);
  };
  return { tool, state, chosen, mouse };
}

let field: ReturnType<typeof battlefield>;
beforeEach(() => {
  field = battlefield();
});

describe("the tool that chooses a place", () => {
  test("takes the next click, and is put away then", () => {
    const { tool, state, chosen, mouse } = field;
    mouse("pointerdown", 100, 100);
    expect([chosen.length, state.reached]).toEqual([0, 1]);
    tool.start();
    mouse("pointerdown", 200, 300);
    expect(chosen).toEqual([{ x: 20, z: 30 }]);
    expect([tool.active, state.reached]).toEqual([false, 1]);
  });

  test("keeps the second of two clicks from selecting somebody", () => {
    const { tool, state, chosen, mouse } = field;
    tool.start();
    mouse("pointerdown", 200, 300);
    mouse("pointerdown", 200, 300, 150);
    expect([chosen.length, state.reached]).toEqual([1, 0]);
    mouse("pointerdown", 200, 300);
    expect([chosen.length, state.reached]).toEqual([1, 1]);
  });

  test("stays in use after a click beside the map, and leaves the other buttons alone", () => {
    const { tool, state, chosen, mouse } = field;
    tool.start();
    mouse("pointerdown", 1200, 300);
    expect([tool.active, chosen.length, state.reached]).toEqual([true, 0, 0]);
    mouse("pointerdown", 200, 300, 1000, 2);
    expect([tool.active, chosen.length, state.reached]).toEqual([true, 0, 1]);
  });

  test("knows the place at the mouse for as long as it is in use", () => {
    const { tool, mouse } = field;
    mouse("pointermove", 200, 300);
    tool.frame();
    expect(tool.at).toBeUndefined();
    tool.start();
    tool.frame();
    expect(tool.at).toEqual({ x: 20, z: 30 });
    tool.stop();
    expect(tool.at).toBeUndefined();
  });
});
