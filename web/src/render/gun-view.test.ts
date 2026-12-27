import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { Frame } from "../sim/interpolator.ts";
import { Gun } from "../sim/snapshot.ts";
import { TerrainField } from "../terrain/field.ts";
import { GunView } from "./gun-view.ts";
import type { WhereDrawn } from "./trench-places.ts";

const PAGE = { width: 800, height: 600 };

/** One gun for each of these, in squads of their own. */
function frameOf(guns: { gun: Gun; done: number; owner?: number }[]): Frame {
  const count = guns.length;
  const zeros = () => new Float32Array(count);
  return {
    count,
    ids: Int32Array.from(guns, (_, i) => i),
    unitIds: Int32Array.from(guns, (_, i) => i),
    packed: Int32Array.from(guns, ({ owner = 0 }) => owner << 16),
    state: Int32Array.from(guns, ({ gun, done }) => {
      return (Math.round(done * 63) << 24) | (gun << 30);
    }),
    x: zeros(),
    z: zeros(),
    heading: zeros(),
    aim: zeros(),
    learned: new Map(),
  };
}

function shown(guns: Parameters<typeof frameOf>[0], whereDrawn: WhereDrawn = () => undefined) {
  const view = new GunView(new TerrainField(), 0);
  const lens = new THREE.PerspectiveCamera(34, 4 / 3, 1, 900);
  lens.position.set(0, 40, 40);
  lens.lookAt(0, 0, 0);
  lens.updateMatrixWorld();
  view.update(frameOf(guns), lens, PAGE, 1, whereDrawn);
  return view;
}

describe("a ring", () => {
  test("is over our guns only while they are set up or packed up", () => {
    const [half, all] = [0.5, 1];
    expect(shown([{ gun: Gun.packed, done: 0 }]).rings).toBe(0);
    expect(shown([{ gun: Gun.settingUp, done: half }]).rings).toBe(1);
    expect(shown([{ gun: Gun.ready, done: all }]).rings).toBe(0);
    expect(shown([{ gun: Gun.packingUp, done: half }]).rings).toBe(1);
    expect(shown([{ gun: Gun.settingUp, done: half, owner: 1 }]).rings).toBe(0);
  });

  test("is where its gunner is seen, on the ledge in a trench", () => {
    const spot = (whereDrawn?: WhereDrawn) => {
      const { object } = shown([{ gun: Gun.settingUp, done: 0.5 }], whereDrawn);
      const matrix = new THREE.Matrix4();
      object.getMatrixAt(0, matrix);
      return new THREE.Vector3().setFromMatrixPosition(matrix);
    };
    const [there, up] = [spot(), spot(() => ({ x: 0, y: 1, z: 0 }))];
    expect(up.y).toBeLessThan(there.y - 5);
    expect(spot(() => ({ x: 1, y: 0, z: 0 })).x).toBeGreaterThan(there.x + 5);
  });
});
