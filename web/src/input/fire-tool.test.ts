import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Firing, Verdict } from "../sim/firing.ts";
import { FireTool } from "./fire-tool.ts";

const settle = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

/** A flat map seen straight from above, where ten pixels are a metre. */
function battlefield() {
  const view = Object.assign(new EventTarget(), {
    classList: { add: () => {}, remove: () => {} },
    setPointerCapture: () => {},
  });
  vi.stubGlobal("addEventListener", () => {});
  const state = { verdict: "fires" as Verdict, asked: 0, refused: 0, units: [1], now: 0 };
  const orders: unknown[] = [];
  const firing = (at: { x: number; z: number }, queued: boolean): Firing => ({
    unit: 1,
    verdict: state.verdict,
    whom: undefined,
    queued,
    from: { x: 0, z: 0 },
    at,
    spread: 2,
    danger: 6,
    walls: undefined,
  });
  const tool = new FireTool(view as unknown as HTMLElement, {
    placeAt: (x, y) => ({ x: x / 10, z: y / 10 }),
    units: () => state.units,
    preview: async (_, at, queue) => {
      state.asked++;
      return [firing(at, queue)];
    },
    fire: (units, at, queue) => orders.push({ units, at, queue }),
    refused: () => state.refused++,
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
    Object.defineProperty(event, "timeStamp", { value: state.now });
    view.dispatchEvent(event);
  };
  /** Long after the last one, unless it says how long. */
  const click = async (x: number, y: number, more: object = {}, after = 1000) => {
    state.now += after;
    mouse("pointermove", x, y, more);
    mouse("pointerdown", x, y, more);
    mouse("pointerup", x, y, more);
    await settle();
  };
  return { tool, state, orders, mouse, click, view };
}

let field: ReturnType<typeof battlefield>;
beforeEach(() => {
  field = battlefield();
});

describe("a second click on the same place soon after the first", () => {
  /** What is left of a click for whoever selects units with it. */
  const others = () => {
    const seen = vi.fn();
    field.view.addEventListener("pointerdown", seen);
    return seen;
  };

  test("belongs to the order, and selects nobody", async () => {
    const { tool, orders, click } = field;
    const selects = others();
    tool.start();
    await click(200, 300);
    expect(tool.active).toBe(false);
    await click(204, 297, {}, 200);
    expect(orders).toHaveLength(1);
    expect(selects).not.toHaveBeenCalled();
    await click(204, 297);
    expect(selects, "that was another one").toHaveBeenCalledTimes(1);
    expect(orders).toHaveLength(1);
  });

  test("does so before the simulation has answered too", () => {
    const { tool, state, mouse } = field;
    const selects = others();
    tool.start();
    for (const type of ["pointerdown", "pointerup", "pointerdown", "pointerup"]) {
      state.now += 50;
      mouse(type, 200, 300);
    }
    expect(state.asked).toBe(1);
    expect(selects).not.toHaveBeenCalled();
  });

  test("queues nothing more with Shift, but one on another place does", async () => {
    const { tool, orders, click } = field;
    const shift = { shiftKey: true };
    tool.start();
    await click(200, 300, shift);
    await click(200, 300, shift, 200);
    expect(orders).toHaveLength(1);
    await click(300, 300, shift, 200);
    expect(orders).toHaveLength(2);
    await click(300, 300, shift);
    expect(orders).toHaveLength(3);
  });

  test("is not one if the tool was chosen again in between", async () => {
    const { tool, orders, click } = field;
    tool.start();
    await click(200, 300);
    tool.start();
    await click(200, 300, {}, 200);
    expect(orders).toHaveLength(2);
  });
});

describe("choosing a place to fire at", () => {
  test("a click there gives the order and puts the tool away", async () => {
    const { tool, orders, click } = field;
    await click(200, 300);
    expect(orders, "before it is in use").toEqual([]);
    tool.start();
    await click(200, 300);
    expect(orders).toEqual([{ units: [1], at: { x: 20, z: 30 }, queue: false }]);
    expect(tool.active).toBe(false);
  });

  test("what was clicked counts, whatever key comes before the answer", async () => {
    const { tool, orders, click, state } = field;
    tool.start();
    const clicked = click(200, 300, { shiftKey: true });
    tool.stop();
    state.units = [2];
    await clicked;
    expect(orders).toEqual([{ units: [1], at: { x: 20, z: 30 }, queue: true }]);
    expect(tool.active).toBe(false);
  });

  test("with Shift the order is queued, and the next place can be chosen", async () => {
    const { tool, orders, click } = field;
    tool.start();
    await click(200, 300, { shiftKey: true });
    await click(400, 300, { shiftKey: true });
    expect(orders).toEqual([
      { units: [1], at: { x: 20, z: 30 }, queue: true },
      { units: [1], at: { x: 40, z: 30 }, queue: true },
    ]);
    expect(tool.active).toBe(true);
  });

  test("a click where nobody can fire gives no order, and the tool stays", async () => {
    const { tool, orders, click, state } = field;
    tool.start();
    for (const verdict of ["too-close", "too-far", "blocked"] as const) {
      state.verdict = verdict;
      await click(200, 300);
    }
    expect(orders).toEqual([]);
    expect(state.refused).toBe(3);
    expect(tool.active).toBe(true);
    // Their own side can still leave, and what is in the way can fall.
    for (const verdict of ["own-side", "short"] as const) {
      state.verdict = verdict;
      tool.start();
      await click(200, 300);
    }
    expect(orders).toHaveLength(2);
  });

  test("the click is for nobody else while it is in use", async () => {
    const { tool, view, mouse } = field;
    const selects = vi.fn();
    view.addEventListener("pointerdown", selects);
    mouse("pointerdown", 1, 1);
    tool.start();
    mouse("pointerdown", 1, 1);
    mouse("pointerdown", 1, 1, { button: 2 });
    expect(selects).toHaveBeenCalledTimes(2);
  });
});

describe("the place at the mouse", () => {
  test("is asked about when it moves, and now and then while it rests", async () => {
    const { tool, mouse, state } = field;
    tool.frame(0);
    expect(tool.aim, "not in use").toBeUndefined();
    tool.start();
    mouse("pointermove", 200, 300);
    tool.frame(1000);
    expect(tool.aim).toEqual({ at: { x: 20, z: 30 }, firings: [] });
    await settle();
    tool.frame(1010);
    expect(state.asked).toBe(1);
    expect(tool.aim?.firings).toMatchObject([{ unit: 1, at: { x: 20, z: 30 } }]);
    tool.frame(1200);
    expect(state.asked, "at rest").toBe(1);
    tool.frame(1000 + 400);
    expect(state.asked).toBe(2);
    await settle();
    mouse("pointermove", 210, 300);
    tool.frame(1000 + 430);
    expect(state.asked, "not in every frame").toBe(2);
    // Until the answer is there, the marks go with the mouse.
    expect(tool.aim?.firings).toMatchObject([{ at: { x: 21, z: 30 } }]);
    tool.frame(1000 + 470);
    expect(state.asked).toBe(3);
  });

  test("is asked about again as soon as somebody else is selected, or Shift is down", async () => {
    const { tool, mouse, state } = field;
    tool.start();
    mouse("pointermove", 200, 300);
    tool.frame(1000);
    await settle();
    state.units = [2];
    tool.frame(1070);
    expect(state.asked).toBe(2);
    await settle();
    mouse("pointermove", 200, 300, { shiftKey: true });
    tool.frame(1140);
    await settle();
    expect(tool.aim?.firings).toMatchObject([{ queued: true }]);
  });

  test("is none beside the battlefield or once the tool is put away", async () => {
    const { tool, mouse } = field;
    tool.start();
    mouse("pointermove", 200, 300);
    tool.frame(1000);
    mouse("pointerleave", 0, 0);
    tool.frame(1010);
    expect(tool.aim).toBeUndefined();
    mouse("pointermove", 200, 300);
    tool.frame(2000);
    expect(tool.aim).toBeDefined();
    tool.stop();
    await settle();
    expect(tool.aim).toBeUndefined();
  });
});
