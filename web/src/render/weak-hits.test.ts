import { expect, test } from "vitest";
import type { Frame } from "../sim/interpolator.ts";
import type { BattleEvent } from "../sim/snapshot.ts";
import { type Struck, struckIn } from "./weak-hits.ts";

const TANK = 1;
const wide = (kind: number) => (kind === TANK ? 2 : 0.4);

/** A tank at 50, 40 that looks east, and a soldier next to it. */
const frame = {
  count: 2,
  ids: Int32Array.of(3, 8),
  packed: Int32Array.of(0, TANK),
  x: Float32Array.of(50.5, 50),
  z: Float32Array.of(41, 40),
  heading: Float32Array.of(0, Math.PI / 2),
} as unknown as Frame;

function shot(x: number, z: number, weak?: "side" | "back"): BattleEvent {
  const at = { toX: 50.3, toZ: 40.1, hit: true, weak };
  return { type: "shot", tick: 1, weapon: 0, entity: 1, x, z, ...at };
}

const struck = (event: BattleEvent): Struck | undefined => struckIn(event, frame, wide);

test("a hit from behind is marked behind the vehicle that it struck", () => {
  expect(struck(shot(10, 45, "back"))).toEqual({ entity: 8, side: "back", turn: Math.PI });
});

test("a hit from one side is marked there", () => {
  expect(struck(shot(52, 0, "side"))).toEqual({ entity: 8, side: "side", turn: -Math.PI / 2 });
  expect(struck(shot(48, 90, "side"))).toEqual({ entity: 8, side: "side", turn: Math.PI / 2 });
});

test("nothing else is marked", () => {
  expect(struck(shot(90, 40))).toBeUndefined();
  const elsewhere = { ...shot(10, 45, "back"), toX: 70 } as BattleEvent;
  expect(struck(elsewhere)).toBeUndefined();
  expect(struck({ type: "blast", tick: 1, weapon: 0, entity: -1, x: 50, z: 40 })).toBeUndefined();
});
