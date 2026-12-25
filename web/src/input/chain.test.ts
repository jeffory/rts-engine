import { describe, expect, test } from "vitest";
import { Chain, type Point } from "./chain.ts";

const [A, B, C]: Point[] = [
  [10, 10],
  [20, 10],
  [20, 20],
] as Point[] as [Point, Point, Point];

function chainOf(...corners: Point[]): Chain {
  const chain = new Chain();
  for (const at of corners) chain.place(at);
  return chain;
}

describe("a chain of trenches", () => {
  test("begins with a click, and its end follows the mouse", () => {
    const chain = new Chain();
    chain.move(C);
    expect(chain.line).toEqual([]);
    chain.place(A);
    expect(chain.placed).toEqual([A]);
    chain.move(C);
    expect(chain.line).toEqual([A, C]);
    chain.move(B);
    expect(chain.line).toEqual([A, B]);
    expect(chain.pieces).toBe(0);
  });

  test("gets a corner with every click", () => {
    const chain = chainOf(A, B);
    expect(chain.pieces).toBe(1);
    chain.move(C);
    expect(chain.line).toEqual([A, B, C]);
    // Only what has been clicked is there to stay.
    expect(chain.placed).toEqual([A, B]);
    chain.place(C);
    expect(chain.placed).toEqual([A, B, C]);
    expect(chain.pieces).toBe(2);
  });

  test("ends at its last corner while the mouse is elsewhere", () => {
    const chain = chainOf(A, B);
    chain.move(C);
    chain.move(undefined);
    expect(chain.line).toEqual([A, B]);
  });

  test("does not grow by a click on its own end", () => {
    const chain = chainOf(A, B);
    chain.move([20.2, 10.1]);
    expect(chain.line).toEqual([A, B]);
    chain.place([20.2, 10.1]);
    expect(chain.placed).toEqual([A, B]);
  });

  test("gives its pieces back one by one, but not the first", () => {
    const chain = chainOf(A, B, C);
    chain.move([90, 90]);
    expect(chain.back()).toBe(true);
    expect(chain.placed).toEqual([A, B]);
    expect(chain.line).toEqual([A, B, [90, 90]]);
    expect(chain.back()).toBe(false);
    expect(chain.placed).toEqual([A, B]);
  });
});

describe("what a chain would dig now", () => {
  test("is everything that has been clicked", () => {
    const chain = chainOf(A, B);
    chain.move(C);
    expect(chain.sure).toEqual([A, B]);
  });

  test("goes to the mouse while there is only a start", () => {
    const chain = chainOf(A);
    chain.move(C);
    expect(chain.sure).toEqual([A, C]);
    chain.move(undefined);
    expect(chain.sure).toEqual([A]);
  });
});
