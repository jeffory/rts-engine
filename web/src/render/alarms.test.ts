import { describe, expect, test } from "vitest";
import type { Frame } from "../sim/interpolator.ts";
import type { BattleEvent } from "../sim/snapshot.ts";
import { TerrainField } from "../terrain/field.ts";
import { Alarms } from "./alarms.ts";

const frameOf = (members: readonly [unit: number, x: number, z: number][]): Frame =>
  ({
    count: members.length,
    unitIds: Int32Array.from(members, ([unit]) => unit),
    x: Float32Array.from(members, ([, x]) => x),
    z: Float32Array.from(members, ([, , z]) => z),
  }) as unknown as Frame;

const EAST = Math.PI / 2;
const alarm = (unit: number, heading: number): BattleEvent => ({
  type: "alarm",
  tick: 1,
  weapon: 255,
  entity: unit,
  unit,
  heading,
  x: 11,
  z: 21,
});
const shot = { ...alarm(3, 0), type: "blast" } as BattleEvent;

describe("the arc towards those who fire from the dark", () => {
  const squad = frameOf([
    [2, 50, 50],
    [3, 10, 20],
    [3, 14, 20],
  ]);

  test("is around the whole unit, and goes along with it", () => {
    const alarms = new Alarms(new TerrainField());
    alarms.update(squad, [alarm(3, EAST), shot], 0.05);
    expect(alarms.live).toMatchObject([{ unit: 3, heading: EAST, x: 12, z: 20 }]);
    alarms.update(frameOf([[3, 30, 20]]), [], 0.05);
    expect(alarms.live).toMatchObject([{ x: 30, z: 20 }]);
  });

  test("lasts while they go on firing, and then goes", () => {
    const alarms = new Alarms(new TerrainField());
    for (let i = 0; i < 10; i++) alarms.update(squad, [alarm(3, EAST)], 0.5);
    expect(alarms.live).toHaveLength(1);
    for (let i = 0; i < 6; i++) alarms.update(squad, [], 0.5);
    expect(alarms.live).toEqual([]);
  });

  test("there is one for each direction", () => {
    const alarms = new Alarms(new TerrainField());
    alarms.update(squad, [alarm(3, EAST), alarm(3, 0), alarm(2, 0)], 0.05);
    expect(alarms.live).toHaveLength(3);
  });

  test("stays where the last of a unit fell", () => {
    const alarms = new Alarms(new TerrainField());
    alarms.update(frameOf([]), [alarm(3, EAST)], 0.05);
    expect(alarms.live).toMatchObject([{ x: 11, z: 21 }]);
  });
});
