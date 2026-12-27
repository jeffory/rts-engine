import { expect, test } from "vitest";
import { placesOf, signOf } from "./fall-back.ts";
import { middlesOf } from "./sight/squad-signs.ts";
import { decodeRefuge, Kept, type Tended } from "./sim/refuge.ts";
import { Order } from "./sim/snapshot.ts";

const refuge = {
  ...{ x: 60, z: 108, radius: 16, edge: { x: 60, z: 108 } },
  ...{ chosen: false, left: 20, tended: [] },
};
const waits: Tended = {
  ...{ unit: 3, kept: Kept.not, has: 4, full: 8 },
  ...{ companion: false, percent: 50, seconds: 4, health: 100 },
};

test("the answer is read with a row for each unit that lacks something", () => {
  const head = [6000, 3000, 6000, 10800, 1600, 1, 20];
  const words = Int32Array.of(
    ...head,
    ...[3, 0, 4, 8, 0, 50, 61, 90],
    ...[5, 2, 2, 3, 1, 0, 300, 100],
  );
  const read = decodeRefuge(words.buffer);
  expect(read).toMatchObject({ x: 60, z: 30, edge: { x: 60, z: 108 }, chosen: true, left: 20 });
  expect(read?.tended).toEqual([
    { ...waits, seconds: 4, health: 90 },
    {
      ...{ unit: 5, kept: Kept.enemyNear, has: 2, full: 3 },
      ...{ companion: true, percent: 0, seconds: 15, health: 100 },
    },
  ]);
  expect(decodeRefuge(new ArrayBuffer(0))).toBeUndefined();
});

test("the place is marked when somebody thinks about it, and not all the time", () => {
  expect(placesOf(undefined, true, undefined)).toEqual([]);
  expect(placesOf(refuge, false, undefined)).toEqual([]);
  expect(placesOf(refuge, true, undefined)).toEqual([
    { x: 60, z: 108, radius: 16, words: "Fall-back point. 20 can still come" },
  ]);
  const last = { ...refuge, left: 0 };
  expect(placesOf(last, true, undefined)[0]?.words).toBe("Fall-back point. Nobody left to come");
});

test("with a chosen place both are marked, as new people come only to the edge", () => {
  expect(placesOf({ ...refuge, x: 20, z: 30, chosen: true }, true, undefined)).toEqual([
    { x: 20, z: 30, radius: 16, words: "Fall-back point" },
    { x: 60, z: 108, radius: 16, words: "New people come here. 20 can still come" },
  ]);
});

test("while another one is being chosen only that one is marked", () => {
  const at = { x: 20, z: 30 };
  expect(placesOf(refuge, true, at)).toEqual([{ ...at, radius: 16, words: "" }]);
});

test("a sign says what happens to a unit that goes back, charges or gets better", () => {
  const sign = (order: Order, tended?: Partial<Tended>) =>
    signOf({ unit: 3, order, tended: tended && { ...waits, ...tended } });
  expect(sign(Order.Move)).toBeUndefined();
  expect(sign(Order.FallBack)).toEqual({ unit: 3, picture: "back", words: "" });
  expect(sign(Order.Charge)).toEqual({ unit: 3, picture: "charge", words: "" });
  expect(sign(Order.None, {})).toEqual({
    ...{ unit: 3, picture: "joins", words: "4 of 8", percent: 50 },
  });
  // Nobody is missing, or nobody is left to come, but the wounded are treated.
  expect(sign(Order.None, { has: 8, health: 60 })).toMatchObject({ words: "60%", percent: 60 });
  const healed = { kept: Kept.nobodyLeft, health: 60 };
  expect(sign(Order.None, healed)).toMatchObject({ words: "60%", percent: 60 });
  // While nothing gets better the words in the panel say why.
  for (const kept of Object.values(Kept)) {
    if (kept !== Kept.not) expect(sign(Order.None, { kept })).toBeUndefined();
  }
  const shotAt = { kept: Kept.underFire, health: 60 };
  expect(sign(Order.None, shotAt)).toBeUndefined();
});

test("a sign is above the middle of those who are left", () => {
  const frame = {
    count: 3,
    unitIds: Int32Array.of(4, 7, 7),
    x: Float32Array.of(1, 10, 20),
    z: Float32Array.of(1, 40, 60),
  };
  const middles = middlesOf(new Set([7, 9]), frame);
  expect([...middles]).toEqual([[7, { x: 15, z: 50, count: 2 }]]);
});
