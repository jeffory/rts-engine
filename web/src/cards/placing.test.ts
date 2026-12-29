import { describe, expect, test } from "vitest";
import { aside, type Block, beside, roomAt } from "./placing.ts";

const block = (left: number, top: number, right: number, bottom: number): Block => ({
  left,
  top,
  right,
  bottom,
});
const WINDOW = { left: 0, right: 1000 };

describe("the room at a place", () => {
  const minimap = block(800, 600, 1000, 800);
  const groups = block(0, 100, 90, 400);

  test("ends at whatever is at the same height, and at the window", () => {
    expect(roomAt(500, 500, 700, [minimap, groups], WINDOW)).toEqual([0, 800]);
    expect(roomAt(500, 300, 700, [minimap, groups], WINDOW)).toEqual([90, 800]);
    expect(roomAt(500, 420, 580, [minimap, groups], WINDOW)).toEqual([0, 1000]);
  });

  test("is on the wider side of what is right above it", () => {
    for (const x of [10, 45, 80]) {
      expect(roomAt(x, 300, 700, [minimap, groups], WINDOW)).toEqual([90, 800]);
    }
    for (const x of [810, 900, 990]) {
      expect(roomAt(x, 500, 700, [minimap, groups], WINDOW)).toEqual([0, 800]);
    }
  });
});

describe("a scale that may move so that its words fit", () => {
  const card = { words: 300, least: 200, labels: 80, gap: 20 };

  test("stays where it is if they do", () => {
    expect(aside(400, card, [0, 1000])).toBe(400);
    expect(aside(680, card, [0, 1000])).toBe(680);
  });

  test("goes only as far to the left as it has to", () => {
    expect(aside(750, card, [0, 1000])).toBe(680);
    expect(aside(400, card, [0, 600])).toBe(280);
  });

  test("always keeps room for its labels", () => {
    expect(aside(400, card, [100, 480])).toBe(180);
    expect(aside(20, card, [0, 1000])).toBe(80);
  });
});

describe("a scale with words beside it", () => {
  // The words are 300 wide and begin 20 beside it. The labels take 80 on its other side.
  const card = { words: 300, least: 300, labels: 80, gap: 20 };

  test("has them on the right if they fit there", () => {
    expect(beside(400, card, [0, 1000])).toEqual({ x: 400, flip: false, words: 300 });
  });

  test("has them on the left otherwise", () => {
    expect(beside(750, card, [0, 1000])).toEqual({ x: 750, flip: true, words: 300 });
  });

  test("keeps them on the right for as long as they are wide enough to be read", () => {
    const narrow = { ...card, least: 200 };
    expect(beside(750, narrow, [0, 1000])).toEqual({ x: 750, flip: false, words: 230 });
    expect(beside(790, narrow, [0, 1000])).toEqual({ x: 790, flip: true, words: 300 });
    expect(beside(790, { ...narrow, words: 150 }, [0, 1000]).flip).toBe(false);
  });

  test("takes the wider side if they fit on neither, and they become narrower", () => {
    expect(beside(300, card, [100, 560])).toEqual({ x: 300, flip: false, words: 240 });
    expect(beside(330, card, [60, 560])).toEqual({ x: 330, flip: true, words: 250 });
  });

  test("moves aside if there is no room for its labels", () => {
    expect(beside(50, card, [0, 1000])).toEqual({ x: 80, flip: false, words: 300 });
    expect(beside(970, card, [0, 1000])).toEqual({ x: 920, flip: true, words: 300 });
  });
});
