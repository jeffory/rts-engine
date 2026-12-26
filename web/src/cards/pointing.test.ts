import { beforeEach, describe, expect, test } from "vitest";
import { Pointing, REST_MS } from "./pointing.ts";

/** Portraits are 50 pixels wide, with 10 pixels between them. */
const find = ({ x }: { x: number }): string | undefined =>
  x % 60 < 50 ? `portrait ${Math.floor(x / 60)}` : undefined;

let pointing: Pointing<string>;
let now: number;
beforeEach(() => {
  pointing = new Pointing();
  now = 1000;
});
const mouse = (x: number, buttons = 0) => pointing.move({ x, y: 0 }, buttons, now);
const later = (ms: number) => {
  now += ms;
  return pointing.at(now, find);
};

describe("a card", () => {
  test("opens where the mouse rests for a moment, and not where it only passes", () => {
    mouse(10);
    expect(later(REST_MS - 1)).toBeUndefined();
    expect(later(1)).toBe("portrait 0");

    pointing = new Pointing();
    for (let x = 0; x < 500; x += 20) {
      mouse(x);
      expect(later(100)).toBeUndefined();
    }
  });

  test("does not mind a hand that trembles", () => {
    mouse(10);
    later(300);
    mouse(13);
    expect(later(100)).toBe("portrait 0");
  });

  test("goes along to the neighbour at once, and closes soon after the mouse has left", () => {
    mouse(10);
    later(REST_MS);
    mouse(55);
    expect(later(16)).toBe("portrait 0");
    mouse(70);
    expect(later(16)).toBe("portrait 1");
    mouse(55);
    expect(later(200)).toBeUndefined();
  });

  test("closes with a click, and stays away until the mouse has gone elsewhere", () => {
    mouse(10);
    later(REST_MS);
    pointing.press({ x: 10, y: 0 });
    expect(later(16)).toBeUndefined();
    pointing.letGo(now);
    expect(later(5000)).toBeUndefined();
    mouse(30);
    expect(later(5000)).toBeUndefined();
    mouse(130);
    expect(later(REST_MS)).toBe("portrait 2");
  });

  test("never opens while a button is down, with the key neither", () => {
    pointing.press({ x: 300, y: 0 });
    mouse(10, 1);
    expect(later(1000)).toBeUndefined();
    pointing.hold(true);
    expect(later(1000)).toBeUndefined();
  });

  test("is not held up by a button that was let go outside of the window", () => {
    pointing.press({ x: 300, y: 0 });
    mouse(250, 1);
    mouse(130, 0);
    expect(later(REST_MS)).toBe("portrait 2");
  });

  test("opens at once while the key is held, and even after a click", () => {
    mouse(10);
    pointing.hold(true);
    expect(later(0)).toBe("portrait 0");
    mouse(130);
    expect(later(0)).toBe("portrait 2");
    pointing.hold(false);
    expect(later(16)).toBeUndefined();

    pointing.press({ x: 130, y: 0 });
    pointing.letGo(now);
    pointing.hold(true);
    expect(later(0)).toBe("portrait 2");
  });

  test("stays when the key is let go if the mouse has rested there anyway", () => {
    mouse(10);
    pointing.hold(true);
    later(REST_MS + 100);
    pointing.hold(false);
    expect(later(16)).toBe("portrait 0");
  });

  test("closes with any other key, because the player looks at the battle again", () => {
    mouse(10);
    later(REST_MS);
    pointing.key();
    expect(later(5000)).toBeUndefined();
  });

  test("closes when the mouse leaves the window", () => {
    mouse(10);
    later(REST_MS);
    pointing.leave();
    expect(later(200)).toBeUndefined();
  });
});

describe("the keyboard alone", () => {
  test("opens a card for what has the focus, and goes along with it", () => {
    pointing.focus("portrait 3", now);
    expect(later(REST_MS - 1)).toBeUndefined();
    expect(later(1)).toBe("portrait 3");
    pointing.focus(undefined, now);
    pointing.focus("portrait 4", now);
    expect(later(16)).toBe("portrait 4");
    pointing.focus(undefined, now);
    expect(later(200)).toBeUndefined();
  });

  test("closes it again without moving on", () => {
    pointing.focus("portrait 3", now);
    later(REST_MS);
    pointing.key();
    expect(later(5000)).toBeUndefined();
    pointing.hold(true);
    expect(later(0)).toBe("portrait 3");
  });

  test("gives way to a mouse that moves, and takes over from one that rests", () => {
    pointing.focus("portrait 3", now);
    later(REST_MS);
    mouse(10);
    expect(later(16)).toBe("portrait 0");
    pointing.focus("portrait 4", now);
    expect(later(16)).toBe("portrait 4");
  });
});
