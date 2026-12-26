import { expect, test } from "vitest";
import { Calls } from "./calls.ts";

test("of several alerts at once the most pressing one is heard", () => {
  expect(new Calls().next(["help", "attack"])).toBe("attack");
  expect(new Calls().next(["work", "attack", "lost"])).toBe("lost");
  expect(new Calls().next([])).toBeUndefined();
});

test("another one so soon is silent, unless it is more pressing", () => {
  const calls = new Calls();
  expect(calls.next(["help"])).toBe("help");
  expect(calls.next(["work"])).toBeUndefined();
  expect(calls.next(["attack"])).toBe("attack");
  expect(calls.next(["attack"])).toBeUndefined();
  expect(calls.next(["bunker"])).toBe("bunker");
  expect(calls.next(["lost"])).toBeUndefined();
  calls.pass(5);
  expect(calls.next(["work"])).toBe("work");
});
