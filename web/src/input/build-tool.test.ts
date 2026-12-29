import { beforeEach, describe, expect, test, vi } from "vitest";
import { BuildTool } from "./build-tool.ts";

const settle = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

/** A flat map seen straight from above, where ten pixels are a metre. */
function battlefield() {
  const classes = new Set<string>();
  const view = Object.assign(new EventTarget(), {
    classList: {
      add: (name: string) => classes.add(name),
      remove: (n: string) => classes.delete(n),
    },
    setPointerCapture: () => {},
  });
  const state = { fits: true, kind: "barracks", units: [1] };
  const orders: unknown[] = [];
  const refused: string[] = [];
  /** What the simulation has been asked and has not answered yet. */
  let waiting: (() => void)[] = [];
  const tool = new BuildTool<{ kind: string; units: number[] }>(view as unknown as HTMLElement, {
    groundAt: (x, y) => ({ x: x / 10, z: y / 10 }),
    ahead: () => 0,
    chosen: () => ({ kind: state.kind, units: state.units }),
    preview: () =>
      new Promise((answer) => {
        waiting.push(() => answer({ fits: state.fits, floor: 0, obstacle: undefined }));
      }),
    build: (chosen, { x, z }, queue) => orders.push({ ...chosen, x, z, queue }),
    refused: ({ kind }) => refused.push(kind),
  });
  const mouse = (type: string, x: number, y: number, more: object = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      button: 0,
      clientX: x,
      clientY: y,
      pointerId: 1,
      shiftKey: false,
      ...more,
    });
    view.dispatchEvent(event);
    return event;
  };
  const click = (x: number, y: number, more: object = {}) => {
    for (const type of ["pointermove", "pointerdown", "pointerup"]) mouse(type, x, y, more);
  };
  const answer = async () => {
    for (let i = 0; i < 4; i++) {
      const asked = waiting;
      waiting = [];
      for (const now of asked) now();
      await settle();
    }
  };
  return { tool, state, orders, refused, classes, mouse, click, answer };
}

let field: ReturnType<typeof battlefield>;
beforeEach(() => {
  vi.stubGlobal("addEventListener", () => {});
  field = battlefield();
  field.tool.start();
});

const BARRACKS = { kind: "barracks", units: [1], x: 40, z: 30, queue: false };

test("a click builds there and puts the tool away", async () => {
  field.click(400, 300);
  await field.answer();
  expect(field.orders).toEqual([BARRACKS]);
  expect(field.tool.active).toBe(false);
  expect(field.classes.size).toBe(0);
});

test("where it does not fit nothing is built, and the tool stays in use", async () => {
  field.state.fits = false;
  field.click(400, 300);
  await field.answer();
  expect([field.orders, field.refused]).toEqual([[], ["barracks"]]);
  expect(field.tool.active).toBe(true);
  field.state.fits = true;
  field.click(400, 300);
  await field.answer();
  expect(field.orders).toEqual([BARRACKS]);
});

describe("before the simulation has answered", () => {
  test("the player can put the tool away, and what was clicked is built all the same", async () => {
    field.click(400, 300);
    field.tool.stop();
    await field.answer();
    expect(field.orders).toEqual([BARRACKS]);
    expect(field.tool.active).toBe(false);
  });

  test("they can go on with another building", async () => {
    field.click(400, 300);
    field.tool.stop();
    field.state.kind = "bunker";
    field.tool.start();
    await field.answer();
    expect(field.orders).toEqual([BARRACKS]);
    // That one is still to be placed.
    expect(field.tool.active).toBe(true);
    expect(field.classes).toContain("planning");
    field.click(700, 300);
    await field.answer();
    expect(field.orders[1]).toEqual({ ...BARRACKS, kind: "bunker", x: 70 });
  });

  test("they can select somebody else, who has nothing to do with it", async () => {
    field.click(400, 300);
    field.state.units = [7, 8];
    await field.answer();
    expect(field.orders).toEqual([BARRACKS]);
  });

  test("a second click is not a second building, and selects nobody", async () => {
    field.click(400, 300);
    const seen = field.mouse("pointerdown", 402, 300);
    field.mouse("pointerup", 402, 300);
    expect(seen.cancelBubble).toBe(true);
    await field.answer();
    expect(field.orders).toEqual([BARRACKS]);
  });
});

test("with Shift there can be another one", async () => {
  field.click(400, 300, { shiftKey: true });
  field.click(700, 300, { shiftKey: true });
  await field.answer();
  expect(field.orders).toMatchObject([
    { x: 40, queue: true },
    { x: 70, queue: true },
  ]);
  expect(field.tool.active).toBe(true);
});
