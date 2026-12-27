import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Ready, ThrowPlan } from "../sim/throws.ts";
import { type Screen, ThrowTool } from "./throw-tool.ts";

const settle = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

/** A flat map seen straight from above, where ten pixels are a metre. */
function battlefield(turns = true) {
  const view = Object.assign(new EventTarget(), {
    classList: { add: () => {}, remove: () => {} },
    setPointerCapture: () => {},
  });
  vi.stubGlobal("addEventListener", () => {});
  const state = { ready: "ready" as Ready, refused: 0, units: [1], now: 0 };
  const asked: Screen[] = [];
  const orders: (Screen & { units: number[]; queue: boolean })[] = [];
  const ground = (x: number, y: number) => ({ x: x / 10, z: y / 10 });
  const plan = ({ at }: Screen): ThrowPlan => ({
    unit: 1,
    ready: state.ready,
    waits: 0,
    from: { x: 0, z: 0 },
    reach: 30,
    places: [{ ...at, wide: 4.5 }],
  });
  const tool = new ThrowTool(view as unknown as HTMLElement, {
    turns,
    groundAt: ground,
    groundPast: (_, x, y) => ground(x, y),
    onPage: (x, z) => ({ x: x * 10, y: z * 10 }),
    units: () => state.units,
    plan: async (_, screen) => {
      asked.push(screen);
      return plan(screen);
    },
    throwAt: (units, screen, queue) => orders.push({ units, ...screen, queue }),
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
  const click = async (x: number, y: number, more: object = {}) => {
    state.now += 1000;
    for (const type of ["pointermove", "pointerdown", "pointerup"]) mouse(type, x, y, more);
    await settle();
  };
  const frame = async () => {
    state.now += 1000;
    tool.frame(state.now);
    await settle();
  };
  return { tool, state, asked, orders, mouse, click, frame };
}

let field: ReturnType<typeof battlefield>;
beforeEach(() => {
  field = battlefield();
});

describe("a click with the tool for smoke", () => {
  test("lays it there, across the way from whoever does it", async () => {
    const { tool, orders, click } = field;
    tool.start();
    await click(200, 300);
    expect(orders).toEqual([
      { units: [1], at: { x: 20, z: 30 }, towards: undefined, queue: false },
    ]);
    expect(tool.active).toBe(false);
  });

  test("with a drag turns it to where that goes", async () => {
    const { tool, orders, mouse, frame, asked } = field;
    tool.start();
    mouse("pointermove", 200, 300);
    mouse("pointerdown", 200, 300);
    expect(tool.pressed).toBe(true);
    mouse("pointermove", 260, 300);
    await frame();
    const [first] = asked;
    expect(first?.at, "it stays where the button went down").toEqual({ x: 20, z: 30 });
    expect(first?.towards?.x).toBeGreaterThan(20);
    expect(first?.towards?.z).toBeCloseTo(30);
    mouse("pointerup", 260, 300);
    await settle();
    expect(orders[0]?.at).toEqual({ x: 20, z: 30 });
    expect(orders[0]?.towards?.x).toBeGreaterThan(20);
  });

  test("keeps the tool with Shift", async () => {
    const { tool, orders, click } = field;
    tool.start();
    await click(200, 300, { shiftKey: true });
    await click(300, 300, { shiftKey: true });
    expect(orders.map(({ queue }) => queue)).toEqual([true, true]);
    expect(tool.active).toBe(true);
  });

  test.each(["waits", "moves", "too-far", "own-side"] as const)(
    "does nothing if it %s",
    async (ready) => {
      const { tool, state, orders, click } = field;
      state.ready = ready;
      tool.start();
      await click(200, 300);
      expect(orders).toEqual([]);
      expect(state.refused).toBe(1);
      expect(tool.active, "somewhere else, or a little later, it may").toBe(true);
    },
  );
});

test("a grenade comes down where the button is let go, and is not turned", async () => {
  const { tool, orders, mouse } = battlefield(false);
  tool.start();
  mouse("pointermove", 200, 300);
  mouse("pointerdown", 200, 300);
  mouse("pointermove", 260, 300);
  mouse("pointerup", 260, 300);
  await settle();
  expect(orders).toEqual([{ units: [1], at: { x: 26, z: 30 }, towards: undefined, queue: false }]);
});

test("a plan is shown before any click, and not after the tool is put away", async () => {
  const { tool, mouse, frame } = field;
  tool.start();
  await frame();
  expect(tool.plan, "the mouse is nowhere yet").toBeUndefined();
  mouse("pointermove", 200, 300);
  await frame();
  expect(tool.plan?.places).toEqual([{ x: 20, z: 30, wide: 4.5 }]);
  tool.stop();
  expect(tool.plan).toBeUndefined();
});
