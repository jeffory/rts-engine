import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Quiet } from "./quiet.ts";

const FRAME_MS = 16;
/** The numbers alone, and the whole list. */
const NUMBERS = { left: 40, top: 200, right: 60, bottom: 400 };
const LIST = { left: 20, top: 200, right: 160, bottom: 400 };
const [ON, BESIDE, AWAY] = [
  [50, 300],
  [140, 300],
  [300, 300],
] as const;

let page: EventTarget;
let edge: EventTarget;
beforeEach(() => {
  [page, edge] = [new EventTarget(), new EventTarget()];
  vi.useFakeTimers({ toFake: ["performance"] });
  vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
  vi.stubGlobal("document", { documentElement: edge });
  vi.stubGlobal("innerWidth", 1920);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function list() {
  const state = { busy: false, measured: 0 };
  const quiet = new Quiet({
    box: (open) => {
      state.measured++;
      return open ? LIST : NUMBERS;
    },
    busy: () => state.busy,
  });
  let open = false;
  const pass = (ms: number) => {
    for (let past = 0; past < ms; past += FRAME_MS) {
      vi.advanceTimersByTime(FRAME_MS);
      open = quiet.frame(performance.now());
    }
    return open;
  };
  const mouse = (type: string, [clientX, clientY]: readonly [number, number], buttons = 0) =>
    page.dispatchEvent(Object.assign(new Event(type), { clientX, clientY, buttons }));
  const move = (to: readonly [number, number], buttons = 0) => mouse("pointermove", to, buttons);
  const click = (at: readonly [number, number]) => {
    mouse("pointerdown", at, 1);
    pass(50);
    mouse("pointerup", at);
  };
  return { quiet, state, pass, mouse, move, click };
}

describe("the mouse", () => {
  test("opens it by resting on the numbers", () => {
    const { move, pass } = list();
    expect(pass(100)).toBe(false);
    move(ON);
    expect(pass(100)).toBe(false);
    expect(pass(60)).toBe(true);
  });

  test("does not open it beside the numbers, but keeps it open there", () => {
    const { move, pass } = list();
    move(BESIDE);
    expect(pass(1000)).toBe(false);
    move(ON);
    expect(pass(200)).toBe(true);
    move(BESIDE);
    expect(pass(3000)).toBe(true);
  });

  test("does not open it on the way past", () => {
    const { move, pass } = list();
    for (let y = 100; y < 500; y += 8) {
      move([50, y]);
      expect(pass(FRAME_MS)).toBe(false);
    }
  });

  test("does not open it at the edge of the screen, where the camera moves", () => {
    const { move, pass } = list();
    for (let x = 200; x > 0; x -= 20) {
      move([x, 300]);
      expect(pass(FRAME_MS)).toBe(false);
    }
    move([0, 300]);
    expect(pass(3000)).toBe(false);
  });

  test("may slip off it for a moment", () => {
    const { move, pass } = list();
    move(ON);
    pass(200);
    move(AWAY);
    expect(pass(150)).toBe(true);
    move(BESIDE);
    expect(pass(1000)).toBe(true);
    move(AWAY);
    expect(pass(300)).toBe(false);
  });

  test("closes it by leaving the window", () => {
    const { move, pass } = list();
    move(ON);
    pass(200);
    edge.dispatchEvent(new Event("pointerleave"));
    expect(pass(300)).toBe(false);
  });

  test("does not open it with a button down or a tool in use", () => {
    const { move, pass, state } = list();
    move(ON, 1);
    expect(pass(1000)).toBe(false);
    move([50, 320]);
    state.busy = true;
    expect(pass(1000)).toBe(false);
    state.busy = false;
    expect(pass(200)).toBe(true);
  });

  test("is there for the ground after a click on it", () => {
    const { move, pass, click } = list();
    move(ON);
    pass(50);
    click(ON);
    expect(pass(600)).toBe(false);
    expect(pass(200)).toBe(true);
  });

  test("costs nothing while it is elsewhere", () => {
    const { move, pass, state } = list();
    move([960, 540]);
    pass(1000);
    expect(state.measured).toBe(0);
  });
});

describe("by hand", () => {
  test("it opens for a few seconds", () => {
    const { quiet, pass } = list();
    quiet.toggle();
    expect(pass(20)).toBe(true);
    expect(pass(3900)).toBe(true);
    expect(pass(200)).toBe(false);
  });

  test("it closes at once the second time", () => {
    const { quiet, pass } = list();
    quiet.toggle();
    pass(500);
    quiet.toggle();
    expect(pass(20)).toBe(false);
    quiet.toggle();
    expect(pass(20)).toBe(true);
  });

  test("it closes under the mouse too, until that comes back", () => {
    const { quiet, pass, move } = list();
    move(ON);
    pass(200);
    quiet.toggle();
    expect(pass(3000)).toBe(false);
    move(AWAY);
    expect(pass(100)).toBe(false);
    move(ON);
    expect(pass(200)).toBe(true);
  });

  test("it does not close under a mouse that has come to it", () => {
    const { quiet, pass, move } = list();
    quiet.toggle();
    pass(1000);
    move(BESIDE);
    expect(pass(6000)).toBe(true);
    move(AWAY);
    expect(pass(300)).toBe(false);
  });

  test("a box that is drawn across it does not hold it", () => {
    const { quiet, pass, move } = list();
    quiet.toggle();
    pass(1000);
    move(BESIDE, 1);
    expect(pass(3200)).toBe(false);
  });
});

test("it is open while the keyboard is on it", () => {
  const { quiet, pass } = list();
  quiet.walked = true;
  expect(pass(9000)).toBe(true);
  quiet.walked = false;
  expect(pass(20)).toBe(false);
});
