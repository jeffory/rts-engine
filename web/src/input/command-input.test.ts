import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CommandInput, type CommandTarget } from "./command-input.ts";
import type { Body } from "./pick-units.ts";
import { RightButton } from "./right-button.ts";
import { Selection } from "./selection.ts";

/** As much of an element as these classes use. */
class Surface extends EventTarget {
  readonly names = new Set<string>();
  readonly classList = {
    add: (...names: string[]) => {
      for (const name of names) this.names.add(name);
    },
    remove: (...names: string[]) => {
      for (const name of names) this.names.delete(name);
    },
    toggle: (name: string, on: boolean) => (on ? this.names.add(name) : this.names.delete(name)),
  };
  hidden = false;
  style = {};
  append(): void {}
  setPointerCapture(): void {}
}

/** A button that has the focus. */
class Control {
  closest(): Control {
    return this;
  }
}

const ENEMY: Body = { unit: 9, kind: 0, owner: 1, x: 500, y: 500, distance: 50, radius: 12 };
const FRIEND: Body = { ...ENEMY, unit: 4, owner: 0, x: 900, y: 900 };
/** Ten pixels are a metre here. */
const HUT = { left: 700, right: 760 };

/** A player with a mouse on a flat map, seen straight from above. */
function player(selected: number[]) {
  const [page, view] = [new Surface(), new Surface()];
  vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
  vi.stubGlobal("document", { createElement: () => new Surface(), body: new Surface() });
  vi.stubGlobal("Element", Control);
  vi.stubGlobal("HTMLInputElement", class {});
  vi.stubGlobal("HTMLSelectElement", class {});
  const orders: unknown[] = [];
  /** Those that were for no units. */
  const clicks: unknown[] = [];
  /** `off` is by how many pixels the way back from the ground to the page is off. */
  const state = { busy: false, off: 0, now: 0, armed: true };
  const target: CommandTarget = {
    bodies: () => [ENEMY, FRIEND],
    groundAt: (x, y) => ({ x: x / 10, z: y / 10 }),
    groundPast: (_, x, y) => ({ x: x / 10, z: y / 10 }),
    onPage: (x, z) => ({ x: x * 10 + state.off, y: z * 10 }),
    send: (units, { at, enemy, friend }, { queue, ...how }) => {
      const x = (at?.x ?? 0) * 10;
      if (how.aim === "guard") orders.push({ guard: friend, units, queue });
      else if (how.aim === "patrol") orders.push({ patrol: units, at, queue, ...how });
      else if (enemy !== undefined) orders.push({ attack: enemy, units, queue });
      else if (x >= HUT.left && x <= HUT.right) orders.push({ visit: units, queue });
      else if (at) orders.push({ move: units, at, queue, ...how });
    },
    wallAt: (x) => (x >= HUT.left && x <= HUT.right ? 40 : Number.POSITIVE_INFINITY),
    garrisonAt: () => undefined,
    able: () => state.armed,
    refused: () => orders.push("refused"),
    stop: () => {},
    fallBack: (units, choose) => orders.push(choose ? "where to" : { back: units }),
    centre: () => {},
    claimed: () => false,
    busy: () => state.busy,
    nextIdle: () => {},
    wholeArmy: () => orders.push("army"),
    nextKind: (by) => orders.push({ kind: by }),
    planTrench: () => {},
    planStructure: () => {},
    planFire: () => orders.push("fire"),
    planSmoke: () => orders.push("smoke"),
    confirm: () => {},
    cancel: () => false,
    back: () => false,
    nothingLeft: () => orders.push("menu"),
    abandon: () => {},
    empty: (x, y) => clicks.push({ empty: [x, y] }),
    aside: (x, y) => clicks.push({ aside: [x, y] }),
  };
  const selection = new Selection();
  selection.replace(selected);
  const surface = view as unknown as HTMLElement;
  const right = new RightButton(surface);
  const input = new CommandInput(surface, right, selection, target, 0);

  const mouse = (type: string, x: number, y: number, more: object) =>
    view.dispatchEvent(
      Object.defineProperty(
        Object.assign(new Event(type), { clientX: x, clientY: y, pointerId: 1, ...more }),
        "timeStamp",
        { value: state.now },
      ),
    );
  const [LEFT, RIGHT] = [
    { button: 0, buttons: 1 },
    { button: 2, buttons: 2 },
  ];
  /** Presses at the first point and goes to the others, without letting go. */
  const press = (which: typeof LEFT, points: Place[], shiftKey = false) => {
    points.forEach(([x, y], i) => {
      mouse(i === 0 ? "pointerdown" : "pointermove", x, y, { ...which, shiftKey });
    });
  };
  const release = (which: typeof LEFT, [x, y]: Place, shiftKey = false) =>
    mouse("pointerup", x, y, { ...which, buttons: 0, shiftKey });
  /** Returns false if the browser is not to do anything with it. */
  const key = (
    code: string,
    { target, ...more }: { target?: unknown; [name: string]: unknown } = {},
    type = "keydown",
  ) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { code, ...more });
    if (target) Object.defineProperty(event, "target", { value: target });
    return page.dispatchEvent(event);
  };
  const blur = () => page.dispatchEvent(new Event("blur"));
  return {
    ...{ orders, clicks, state, selection, right, input, view },
    ...{ mouse, press, release, key, blur, LEFT, RIGHT },
  };
}

type Place = [x: number, y: number];
const FROM: Place = [200, 200];
const SHORT: Place = [210, 200];
const FAR: Place = [300, 200];
const at = { x: 20, z: 20 };
const towards = { x: 30, z: 20 };

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe("while nobody is selected", () => {
  test("a click on the field is about what is there, and lets go of everybody", () => {
    const { clicks, selection, press, release, LEFT } = player([1, 2]);
    press(LEFT, [FROM]);
    release(LEFT, FROM);
    expect(selection.size).toBe(0);
    expect(clicks).toEqual([{ empty: FROM }]);
  });

  test("a click on somebody, or with Shift, is not", () => {
    const { clicks, selection, press, release, LEFT } = player([]);
    press(LEFT, [[900, 900]]);
    release(LEFT, [900, 900]);
    expect(selection.units).toEqual([4]);
    press(LEFT, [FROM], true);
    release(LEFT, FROM, true);
    expect(selection.units).toEqual([4]);
    expect(clicks).toEqual([]);
  });

  test("the right button is for the building that is chosen, if there is one", () => {
    const { orders, clicks, selection, press, release, RIGHT } = player([]);
    press(RIGHT, [FROM]);
    release(RIGHT, FROM);
    expect(clicks).toEqual([{ aside: FROM }]);
    expect(orders).toEqual([]);
    selection.replace([1]);
    press(RIGHT, [FROM]);
    release(RIGHT, FROM);
    expect(clicks).toHaveLength(1);
    expect(orders).toMatchObject([{ move: [1] }]);
  });
});

describe("the right button", () => {
  test("a click sends them there, and says nothing about a direction", () => {
    const { orders, press, release, RIGHT } = player([1, 2]);
    press(RIGHT, [FROM]);
    release(RIGHT, FROM);
    expect(orders).toEqual([
      { move: [1, 2], at, towards: undefined, aim: "move", queue: false, together: true },
    ]);
  });

  test("a drag sends them to where it began, looking the way of the drag", () => {
    const { orders, right, input, view, press, release, RIGHT } = player([1, 2]);
    press(RIGHT, [FROM, SHORT, FAR]);
    expect(orders).toEqual([]);
    expect(input.march).toEqual({ at, towards, aim: "move", queue: false, together: true });
    expect(input.pointer).toEqual({ x: 200, y: 200 });
    expect(right.drag, "the camera stays").toBeUndefined();
    expect([...view.names]).toEqual(["facing"]);
    release(RIGHT, FAR);
    expect(orders).toEqual([
      { move: [1, 2], at, towards, aim: "move", queue: false, together: true },
    ]);
    expect(input.march).toBeUndefined();
    expect([...view.names]).toEqual([]);
  });

  test("with Shift the order waits for those before it", () => {
    const { orders, input, press, release, RIGHT } = player([1]);
    press(RIGHT, [FROM, FAR], true);
    expect(input.march?.queue).toBe(true);
    release(RIGHT, FAR, true);
    expect(orders).toMatchObject([{ towards, queue: true }]);
  });

  test("a hand that was not quite still gives a plain order", () => {
    const { orders, input, press, release, RIGHT } = player([1]);
    press(RIGHT, [FROM, SHORT]);
    expect(input.march).toBeUndefined();
    release(RIGHT, SHORT);
    expect(orders).toMatchObject([{ at, towards: undefined }]);
  });

  test("with nobody selected a drag moves the camera", () => {
    const { orders, right, input, view, press, release, RIGHT } = player([]);
    press(RIGHT, [FROM, SHORT, FAR]);
    expect(right.drag).toEqual({ from: { x: 210, y: 200 }, to: { x: 300, y: 200 } });
    expect(input.march).toBeUndefined();
    expect([...view.names]).toEqual(["dragging"]);
    release(RIGHT, FAR);
    expect(orders).toEqual([]);
  });

  test("and so it does while a tool is in use", () => {
    const { orders, state, right, key, press, release, RIGHT } = player([1]);
    state.busy = true;
    press(RIGHT, [FROM, SHORT, FAR]);
    expect(right.drag).toBeDefined();
    release(RIGHT, FAR);
    state.busy = false;
    key("KeyF");
    press(RIGHT, [FROM, SHORT, FAR]);
    expect(right.drag).toBeDefined();
    release(RIGHT, FAR);
    expect(orders).toEqual([]);
  });

  test("a drag from an enemy or a structure is as good as a click there", () => {
    const { orders, input, press, release, RIGHT } = player([1]);
    press(RIGHT, [[500, 500], FAR]);
    expect(input.march).toBeUndefined();
    release(RIGHT, FAR);
    press(RIGHT, [[720, 300], FAR]);
    expect(input.march).toBeUndefined();
    release(RIGHT, FAR);
    expect(orders).toEqual([
      { attack: 9, units: [1], queue: false },
      { visit: [1], queue: false },
    ]);
  });

  test("a click at the edge of a structure is one on the structure", () => {
    const { orders, state, press, release, RIGHT } = player([1]);
    state.off = 3;
    press(RIGHT, [[759, 300]]);
    release(RIGHT, [759, 300]);
    expect(orders).toEqual([{ visit: [1], queue: false }]);
  });

  test("Escape takes a drag back and keeps the selection", () => {
    const { orders, selection, input, right, press, release, key, mouse, RIGHT } = player([1]);
    press(RIGHT, [FROM, FAR]);
    key("Escape");
    expect(input.march).toBeUndefined();
    mouse("pointermove", 400, 200, RIGHT);
    expect(right.drag).toBeUndefined();
    release(RIGHT, FAR);
    expect(orders).toEqual([]);
    expect(selection.units).toEqual([1]);
  });

  test("a drag that is lost gives no order later", () => {
    const { orders, input, right, press, release, mouse, RIGHT } = player([1]);
    // Let go while the left button was down, which no event says.
    press(RIGHT, [FROM, FAR]);
    mouse("pointermove", 400, 200, { button: -1, buttons: 1 });
    expect(input.march).toBeUndefined();
    release(RIGHT, FAR);
    press(RIGHT, [FROM, FAR]);
    mouse("pointercancel", 0, 0, {});
    release(RIGHT, FAR);
    expect(right.drag).toBeUndefined();
    expect(orders).toEqual([]);
  });
});

describe("attack-move", () => {
  test("can be clicked, or dragged to say which way to look", () => {
    const { orders, input, press, release, key, LEFT } = player([1]);
    key("KeyF");
    press(LEFT, [FROM]);
    release(LEFT, FROM);
    expect(input.aiming).toBe(false);
    key("KeyF");
    press(LEFT, [FROM, FAR]);
    expect(input.march).toMatchObject({ at, towards, aim: "attack" });
    release(LEFT, FAR);
    expect(orders).toEqual([
      { move: [1], at, towards: undefined, aim: "attack", queue: false, together: true },
      { move: [1], at, towards, aim: "attack", queue: false, together: true },
    ]);
  });

  test("Escape puts it away in the middle of a drag", () => {
    const { orders, input, selection, press, release, key, LEFT } = player([1]);
    key("KeyF");
    press(LEFT, [FROM, FAR]);
    key("Escape");
    release(LEFT, FAR);
    expect(input.aiming).toBe(false);
    expect(orders).toEqual([]);
    expect(selection.units).toEqual([1]);
  });
});

describe("a patrol", () => {
  test("goes to where the player clicks, and with Shift to more places", () => {
    const { orders, input, press, release, key, LEFT } = player([1, 2]);
    key("KeyJ");
    expect(input.awaiting).toBe("patrol");
    for (const [place, shift] of [
      [FROM, true],
      [FAR, true],
      [[300, 400], false],
    ] as [Place, boolean][]) {
      press(LEFT, [place], shift);
      release(LEFT, place, shift);
    }
    expect(orders).toMatchObject([
      { patrol: [1, 2], at, queue: true, together: true },
      { patrol: [1, 2], at: towards, queue: true },
      { patrol: [1, 2], at: { x: 30, z: 40 }, queue: false },
    ]);
    expect(input.awaiting).toBeUndefined();
  });

  test("has no direction to look in at the end", () => {
    const { orders, input, press, release, key, LEFT } = player([1]);
    key("KeyJ");
    press(LEFT, [FROM, FAR]);
    expect(input.march).toBeUndefined();
    expect(input.goal).toMatchObject({ at, aim: "patrol" });
    release(LEFT, FAR);
    expect(orders).toMatchObject([{ patrol: [1], at, towards: undefined }]);
  });
});

describe("guarding", () => {
  const ON_IT: Place = [905, 900];
  /** Between the soldiers of a squad there is more room than they are wide. */
  const BESIDE_IT: Place = [925, 900];
  const click = ({ press, release, LEFT }: ReturnType<typeof player>, place: Place) => {
    press(LEFT, [place]);
    release(LEFT, place);
  };

  test("is about a unit of theirs, which need not be hit exactly", () => {
    for (const place of [ON_IT, BESIDE_IT]) {
      const some = player([1, 2]);
      some.mouse("pointermove", ...place, { button: -1, buttons: 0 });
      expect(some.input.goal?.friend, "only while that is asked for").toBeUndefined();
      some.key("KeyN");
      expect(some.input.awaiting).toBe("guard");
      expect(some.input.goal).toMatchObject({ friend: 4, aim: "guard" });
      click(some, place);
      expect(some.orders).toEqual([{ guard: 4, units: [1, 2], queue: false }]);
      expect(some.input.awaiting).toBeUndefined();
      expect(some.selection.units).toEqual([1, 2]);
    }
  });

  test("goes on being asked for after a click on nobody", () => {
    const some = player([1]);
    some.key("KeyN");
    click(some, FROM);
    click(some, [500, 500]);
    expect(some.orders).toMatchObject([{ guard: undefined }, { guard: undefined }]);
    expect(some.input.awaiting).toBe("guard");
    some.key("Escape");
    expect(some.input.awaiting).toBeUndefined();
    expect(some.selection.units).toEqual([1]);
  });

  test("is not about the only one who is to do it", () => {
    const alone = player([4]);
    alone.key("KeyN");
    alone.mouse("pointermove", ...ON_IT, { button: -1, buttons: 0 });
    expect(alone.input.goal?.friend).toBeUndefined();
    const both = player([1, 4]);
    both.key("KeyN");
    both.mouse("pointermove", ...ON_IT, { button: -1, buttons: 0 });
    expect(both.input.goal?.friend).toBe(4);
  });

  test("by a double click selects nobody", () => {
    const some = player([1]);
    some.key("KeyN");
    click(some, ON_IT);
    click(some, ON_IT);
    expect(some.orders).toMatchObject([{ guard: 4 }, { guard: 4 }]);
    expect(some.selection.units).toEqual([1]);
  });
});

test("F, J and N wait for no click if nobody there could do it", () => {
  const { input, orders, state, key, press, release, LEFT } = player([1]);
  state.armed = false;
  for (const code of ["KeyF", "KeyJ", "KeyN"]) {
    key(code);
    expect(input.aiming).toBe(false);
  }
  expect(orders).toEqual(["refused", "refused", "refused"]);
  state.armed = true;
  key("KeyF");
  expect(input.aiming).toBe(true);
  // Something that they cannot do ends what was asked for before.
  state.armed = false;
  key("KeyN");
  expect(input.aiming).toBe(false);
  press(LEFT, [FAR]);
  release(LEFT, FAR);
  expect(orders).toHaveLength(4);
});

test("Y has whoever is selected fall back, and with Shift asks where to", () => {
  const { orders, key } = player([1, 2]);
  key("KeyF");
  key("KeyY");
  key("KeyY", { shiftKey: true });
  key("KeyY", { repeat: true });
  expect(orders).toEqual([{ back: [1, 2] }, "where to"]);
});

test("Z chooses a place to fire at, and gives up an order that is being drawn", () => {
  const { input, orders, press, release, key, RIGHT } = player([1]);
  key("KeyF");
  key("KeyZ");
  expect(input.aiming).toBe(false);
  press(RIGHT, [FROM, FAR]);
  key("KeyZ");
  release(RIGHT, FAR);
  expect(orders).toEqual(["fire", "fire"]);
});

describe("what a click would be about", () => {
  test("is what is below the mouse, and then what the click is about", () => {
    const { orders, input, mouse, press, release, RIGHT } = player([1]);
    expect(input.goal).toBeUndefined();
    const places: Place[] = [FROM, [500, 500], [505, 503], [720, 300]];
    for (const [x, y] of places) {
      mouse("pointermove", x, y, { button: -1, buttons: 0 });
      const before = input.goal;
      expect(before).toMatchObject({ at: { x: x / 10, z: y / 10 }, aim: "move" });
      press(RIGHT, [[x, y]]);
      expect(input.goal).toMatchObject({ ...before });
      release(RIGHT, [x, y]);
      const order = before?.enemy === undefined ? {} : { attack: before.enemy };
      expect(orders.pop()).toMatchObject(order);
    }
    mouse("pointerleave", 0, 0, {});
    expect(input.goal).toBeUndefined();
  });

  test("is nothing while a box is drawn, for that gives no order", () => {
    const { input, press, release, LEFT } = player([1]);
    press(LEFT, [FROM, [202, 200]]);
    expect(input.goal, "it could still be a click").toBeDefined();
    press(LEFT, [FROM, FAR]);
    expect(input.goal).toBeUndefined();
    release(LEFT, FAR);
    expect(input.goal).toBeDefined();
  });

  test("stays the place where the button went down", () => {
    const { input, press, RIGHT } = player([1]);
    press(RIGHT, [FROM, [500, 500]]);
    expect(input.goal).toMatchObject({ at, enemy: undefined });
  });

  test("is what the left button does while that has to say where", () => {
    const { input, mouse, key } = player([1]);
    mouse("pointermove", 200, 200, { button: -1, buttons: 0 });
    key("KeyF");
    expect(input.goal?.aim).toBe("attack");
    input.aim("move");
    expect(input.goal?.aim).toBe("move");
  });
});

describe("a second click", () => {
  const NEAR: Place = [204, 203];

  test("on the same place tells each to go as fast as it can", () => {
    const { orders, state, press, release, RIGHT } = player([1, 2]);
    for (const [now, place] of [
      [1_000, FROM],
      [1_250, NEAR],
      [1_500, FROM],
    ] as const) {
      state.now = now;
      press(RIGHT, [place]);
      release(RIGHT, place);
    }
    // It is the place of the first click, however much the hand shook.
    expect(orders).toMatchObject([
      { at, together: true },
      { at, together: false },
      { at, together: false },
    ]);
  });

  test("that comes later or elsewhere is an order like the first", () => {
    const { orders, state, press, release, RIGHT } = player([1, 2]);
    for (const [now, place] of [
      [1_000, FROM],
      [1_100, FAR],
      [2_000, FAR],
    ] as const) {
      state.now = now;
      press(RIGHT, [place]);
      release(RIGHT, place);
    }
    expect(orders).toMatchObject([{ together: true }, { together: true }, { together: true }]);
  });

  test("for others is an order like the first", () => {
    const { orders, selection, press, release, RIGHT } = player([1, 2]);
    press(RIGHT, [FROM]);
    release(RIGHT, FROM);
    selection.replace([3, 4]);
    press(RIGHT, [FROM]);
    release(RIGHT, FROM);
    expect(orders).toMatchObject([{ together: true }, { move: [3, 4], together: true }]);
  });

  test("may be dragged, and then says as well which way to look", () => {
    const { orders, input, press, release, RIGHT } = player([1, 2]);
    press(RIGHT, [FROM]);
    release(RIGHT, FROM);
    press(RIGHT, [NEAR, FAR]);
    expect(input.march).toEqual({ at, towards, aim: "move", queue: false, together: false });
    release(RIGHT, FAR);
    expect(orders).toMatchObject([{ together: true }, { at, towards, together: false }]);
  });

  test("after dragging from there is an order like the first", () => {
    const { orders, state, press, release, RIGHT } = player([1, 2]);
    state.now = 1_000;
    press(RIGHT, [FROM, FAR]);
    release(RIGHT, FAR);
    state.now = 1_100;
    press(RIGHT, [FROM]);
    release(RIGHT, FROM);
    expect(orders).toMatchObject([{ towards }, { towards: undefined, together: true }]);
  });

  test("with Shift changes the order that waits", () => {
    const { orders, press, release, RIGHT } = player([1, 2]);
    for (const place of [FROM, NEAR]) {
      press(RIGHT, [place], true);
      release(RIGHT, place, true);
    }
    expect(orders).toMatchObject([
      { at, queue: true, together: true },
      { at, queue: true, together: false },
    ]);
  });

  test("of an attack-move does the same, and keeps the selection", () => {
    const { orders, state, selection, input, press, release, key, LEFT } = player([1, 2]);
    state.now = 1_000;
    key("KeyF");
    for (const place of [FROM, NEAR]) {
      press(LEFT, [place]);
      release(LEFT, place);
      state.now += 200;
    }
    expect(orders).toMatchObject([
      { at, aim: "attack", together: true },
      { at, aim: "attack", together: false },
    ]);
    expect(selection.units).toEqual([1, 2]);
    expect(input.aiming).toBe(false);
    // From then on, the button selects again.
    state.now = 3_000;
    press(LEFT, [FROM]);
    release(LEFT, FROM);
    expect(orders).toHaveLength(2);
    expect(selection.units).toEqual([]);
  });

  test("is about the place that the sign beside the mouse is about", () => {
    const { orders, input, state, mouse, press, release, key, LEFT } = player([1, 2]);
    const clock = vi.spyOn(performance, "now").mockImplementation(() => state.now);
    key("KeyF");
    press(LEFT, [FROM]);
    release(LEFT, FROM);
    mouse("pointermove", ...NEAR, { button: -1, buttons: 0 });
    // The left button still gives the order, and at the same place exactly.
    expect(input.goal).toMatchObject({ at, aim: "attack" });
    press(LEFT, [NEAR]);
    release(LEFT, NEAR);
    expect(orders.at(-1)).toMatchObject({ at, aim: "attack", together: false });
    state.now += 1_000;
    expect(input.goal).toMatchObject({ at: { x: 20.4, z: 20.3 }, aim: "move" });
    clock.mockRestore();
  });

  test("after F does not select, even if the first was on an enemy", () => {
    const { orders, selection, press, release, key, LEFT } = player([1, 2]);
    key("KeyF");
    for (let i = 0; i < 2; i++) {
      press(LEFT, [[500, 500]]);
      release(LEFT, [500, 500]);
    }
    expect(orders).toMatchObject([{ attack: 9 }, { attack: 9 }]);
    expect(selection.units).toEqual([1, 2]);
  });

  test("on an enemy or a structure is the same as the first", () => {
    const { orders, press, release, RIGHT } = player([1]);
    for (const place of [
      [500, 500],
      [720, 300],
    ] as Place[]) {
      for (let i = 0; i < 2; i++) {
        press(RIGHT, [place]);
        release(RIGHT, place);
      }
    }
    expect(orders).toMatchObject([{ attack: 9 }, { attack: 9 }, { visit: [1] }, { visit: [1] }]);
  });
});

test("Escape puts one thing away after the other, and then asks for the menu", () => {
  const { orders, input, selection, key } = player([1]);
  key("KeyF");
  key("Escape");
  expect(input.aiming).toBe(false);
  expect(selection.units).toEqual([1]);
  key("Escape");
  expect(selection.units).toEqual([]);
  key("Escape", { repeat: true });
  expect(orders, "held down, it does not run through to it").toEqual([]);
  key("Escape");
  expect(orders).toEqual(["menu"]);
});

describe("the Tab key", () => {
  test("goes through the kinds of the selected units and stays on the page", () => {
    const { orders, key } = player([1, 2]);
    expect(key("Tab")).toBe(false);
    expect(key("Tab", { shiftKey: true })).toBe(false);
    expect(key("Tab", { repeat: true }), "held down").toBe(false);
    expect(orders).toEqual([{ kind: 1 }, { kind: -1 }]);
  });

  test("walks from button to button as usual if nobody needs it", () => {
    const { orders, key, selection } = player([1, 2]);
    expect(key("Tab", { target: new Control() }), "from a button").toBe(true);
    expect(key("Tab", { ctrlKey: true })).toBe(true);
    selection.clear();
    expect(key("Tab")).toBe(true);
    expect(orders).toEqual([]);
  });
});

describe("how far they can shoot", () => {
  const now = () => performance.now();

  test("is shown for as long as V is down", () => {
    const { input, key, blur } = player([1]);
    expect(input.asksRange).toBe(false);
    key("KeyV");
    key("KeyV", { repeat: true });
    expect(input.asksRange).toBe(true);
    // Shift may go down or up meanwhile, as orders are given.
    key("KeyV", { shiftKey: true }, "keyup");
    expect(input.asksRange).toBe(false);
    key("KeyV", { ctrlKey: true });
    expect(input.asksRange).toBe(false);
    // Nobody says that a key was let go in another window.
    key("KeyV");
    blur();
    expect(input.asksRange).toBe(false);
  });

  test("is asked for by aiming an order, from the first moment on", () => {
    const { input, press, release, key, LEFT } = player([1]);
    expect(input.aims(now())).toBe(false);
    key("KeyF");
    expect(input.aims(now())).toBe(true);
    press(LEFT, [FROM]);
    expect(input.aims(now())).toBe(true);
    release(LEFT, FROM);
    expect(input.aims(now())).toBe(false);
  });

  test("does not flash at a quick right-click", () => {
    const { input, press, release, RIGHT } = player([1]);
    press(RIGHT, [FROM]);
    expect(input.aims(now())).toBe(false);
    expect(input.aims(now() + 500)).toBe(true);
    release(RIGHT, FROM);
    expect(input.aims(now() + 500)).toBe(false);
    press(RIGHT, [FROM, FAR]);
    expect(input.aims(now())).toBe(true);
  });

  test("is not asked for by a right button that moves the camera", () => {
    const { input, press, RIGHT } = player([]);
    press(RIGHT, [FROM, FAR]);
    expect(input.aims(now() + 500)).toBe(false);
  });
});
