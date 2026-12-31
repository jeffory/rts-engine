/**
 * What buildings look like on the map until they have models of their own: plain
 * blocks, each after its picture in `sight/buildings`. The front is towards -z,
 * as in `structure-model.ts`.
 */

import * as THREE from "three";
import type { StructureKind } from "../sim/module.ts";
import { BlockBuilder, PAINT, type Ring } from "./block-builder.ts";
import { Builder, type StructureModel } from "./structure-model.ts";

type Look = (b: BlockBuilder, earth: Builder) => void;

const LOOKS: Readonly<Record<string, Look>> = {
  command_post(b) {
    b.footing(14, 11);
    b.hull([
      [12.6, 9.4, 1.4, 0],
      [12.8, 9.6, 1.4, 1.1],
      [10, 7, 1.2, 3.5],
    ]).step();
    b.door(1.4, -4.6, 1.9, 2.3).step();
    b.hull(
      [
        [9, 6, 1, 3.3],
        [10.6, 7.4, 1.4, 4.2],
        [10.6, 7.4, 1.4, 5.6],
        [8.8, 5.6, 1, 6.5],
      ],
      [0, 0, 0],
      PAINT.olive,
    ).step();
    b.box([5.4, 0.7, 0.3], [0.4, 4.6, -3.72], PAINT.glass).box(
      [5.8, 0.16, 0.5],
      [0.4, 5.32, -3.74],
      PAINT.trim,
    );
    b.vent(-2.6, 6.45, 1).vent(-1.2, 6.45, 1).stripe(3.4, 1.3, [1.8, 6.46, -0.6]).step();
    b.mast(5.4, 3.4, 0, 9.4, 0.55).step();
    b.put(new THREE.BoxGeometry(3.4, 1.5, 0.22).rotateX(0.5), PAINT.deep, [5.4, 10, 3.2]);
    b.sacks(-4.8, -5, 2.4).sacks(5.4, -5, 2);
    // Twin guns on the roof, where the shots of `post_guns` come from.
    b.hull(
      [
        [1.8, 1.8, 0.4, 6.4],
        [1.8, 2.2, 0.4, 7],
        [1.3, 1.6, 0.3, 7.9],
      ],
      [2.8, 0, -1.2],
      PAINT.deep,
    );
    for (const x of [2.45, 3.15]) b.tube([x, 7.4, -2.1], [x, 7.4, -4.4], 0.12, PAINT.steel);
  },
  supply_depot(b) {
    b.footing(12, 9);
    for (const x of [-5, 5])
      for (const z of [-3.6, 3.6])
        b.hull(
          [
            [1, 1, 0.25, 0],
            [1, 1, 0.25, 3.2],
          ],
          [x, 0, z],
        );
    b.step();
    b.crates(-3.6, -1.4, 4, 3).step();
    b.crates(-3.6, 1.2, 4, 2).step();
    b.hull(
      [
        [12, 7.6, 1, 3.1],
        [12, 7.6, 1, 3.5],
        [8.4, 4.6, 1, 4.5],
      ],
      [0, 0, 1],
      PAINT.deep,
    ).step();
    b.stripe(4, 1.4, [-1, 4.52, 1]).vent(2.4, 4.45, 1);
    b.tube([4.4, 3.6, 4], [4.4, 5.8, 4], 0.16).tube([4.4, 5.7, 4], [6.3, 6.4, 0.6], 0.12);
    b.crates(-5, -4, 2, 1).crates(3.2, -3.9, 1, 1);
  },
  landing_pad(b) {
    b.footing(18, 15);
    for (const x of [-5.5, 5.5])
      for (const z of [-3, 6.4]) b.box([1.8, 1.5, 1.8], [x, 0, z], PAINT.deep);
    b.step();
    b.hull(
      [
        [17, 14, 4, 1.3],
        [18.6, 15.4, 4.4, 1.7],
        [18.6, 15.4, 4.4, 2.2],
      ],
      [0, 0, 1.7],
      PAINT.deep,
    ).step();
    b.hull(
      [
        [15.4, 12.6, 3.6, 2.2],
        [15.4, 12.6, 3.6, 2.27],
      ],
      [0, 0, 1.7],
      PAINT.olive,
    ).step();
    b.hull(
      [
        [7, 7, 2, 2.27],
        [7, 7, 2, 2.31],
      ],
      [0, 0, 1.7],
      PAINT.pale,
    ).hull(
      [
        [5.8, 5.8, 1.7, 2.31],
        [5.8, 5.8, 1.7, 2.34],
      ],
      [0, 0, 1.7],
    );
    b.stripe(1, 6, [-6.1, 2.27, 1.7]).stripe(1, 6, [6.1, 2.27, 1.7]).step();
    const ramp = new THREE.BoxGeometry(5, 0.3, 4.2).rotateX(-0.56);
    b.put(ramp, PAINT.olive, [0, 1.05, -7.6]).step();
    b.hull(
      [
        [2.6, 2.4, 0.6, 2.2],
        [3, 2.8, 0.7, 3.2],
        [2.4, 2.2, 0.6, 4.4],
      ],
      [5.6, 0, 6.6],
    ).box([1.7, 0.6, 0.2], [5.6, 3.3, 5.16], PAINT.glass);
    for (const [x, turn] of [
      [-7.8, 0.785],
      [7.8, -0.785],
    ] as const) {
      b.put(new THREE.BoxGeometry(4.6, 1.7, 0.25).rotateX(0.5).rotateY(turn), PAINT.deep, [
        x,
        2.8,
        x < 0 ? 6.2 : -3.4,
      ]);
    }
  },
  signal_mast(b) {
    b.footing(6, 6);
    b.hull([
      [5, 4.8, 1, 0],
      [5.4, 5.2, 1.2, 1.1],
      [4.2, 4, 1, 2.5],
    ])
      .door(0.6, -2.4, 1.3, 1.7)
      .step();
    b.stripe(1.2, 1, [-1.2, 2.52, 0.9]).mast(0.4, 0.4, 2.4, 8, 0.6).step();
    b.mast(0.4, 0.4, 8, 13.5, 0.6, 0.5).step();
    b.box([2, 1.8, 0.2], [2, 9, 0.1], PAINT.deep).box(
      [2, 1.8, 0.2],
      [-1.2, 9.6, 0.4],
      PAINT.deep,
      0.5,
    );
    const dish = new THREE.SphereGeometry(1.9, 14, 6, 0, 2 * Math.PI, 0, 0.95).scale(1, -0.7, 1);
    const back = dish.clone();
    b.put(dish.rotateX(-1.05), PAINT.pale, [0.4, 15, 0.5]);
    b.put(back.scale(-1, 1, 1).rotateX(-1.05), PAINT.deep, [0.4, 15, 0.5]);
    b.tube([0.4, 14.6, 0.2], [0.4, 15.4, -1.4], 0.07);
  },
  aid_station(b) {
    b.footing(13, 7);
    for (let i = 0; i < 5; i++) {
      const x = -4.6 + 2.3 * i;
      const rib: Ring[] = [
        [2.2, 5.6, 0.2, 0],
        [2.2, 6.2, 0.2, 1.4],
        [2.2, 6, 0.2, 2.4],
      ];
      b.hull(rib, [x, 0, 0.2], i % 2 ? PAINT.deep : PAINT.olive);
      b.hull(
        [
          [2.2, 6, 0.2, 2.4],
          [2.2, 4.2, 0.2, 3.7],
          [2.2, 1.6, 0.2, 4.1],
        ],
        [x, 0, 0.2],
        PAINT.pale,
      );
      b.step();
    }
    b.box([0.3, 2.5, 3.4], [-5.75, 0.15, 0.2], PAINT.black).box(
      [0.9, 0.2, 3.4],
      [-6.3, 0.05, 0.2],
      PAINT.concrete,
    );
    b.box([1.8, 1, 0.7], [1.2, 1.5, -3.2], PAINT.steel).door(3.6, -2.9, 1.3, 2);
    b.stripe(1.2, 1.2, [4.6, 4.12, 0.2]);
  },
  repair_yard(b) {
    b.footing(14, 12);
    b.box([1, 1.3, 9], [-5.8, 0.1, 0], PAINT.olive).box([1, 1.3, 9], [1.4, 0.1, 0], PAINT.olive);
    b.box([5.8, 0.12, 9.4], [-2.2, 0.17, 0], PAINT.steel).step();
    for (const x of [-5.8, 1.4])
      for (const z of [-3.8, 3.8]) b.box([0.8, 6, 0.8], [x, 0.2, z], PAINT.deep);
    b.step();
    for (const x of [-5.8, 1.4]) b.box([0.7, 0.7, 9.4], [x, 6, 0], PAINT.olive);
    for (const z of [-3.8, 3.8]) b.box([8, 0.7, 0.7], [-2.2, 6, z], PAINT.olive);
    b.step();
    b.box([8.4, 0.6, 1.2], [-2.2, 6.7, -0.6], PAINT.sand).box(
      [1.3, 0.7, 1.4],
      [-1.6, 5.9, -0.6],
      PAINT.trim,
    );
    b.tube([-1.6, 5.9, -0.6], [-1.6, 3.2, -0.6], 0.06)
      .box([0.4, 0.5, 0.3], [-1.6, 2.8, -0.6], PAINT.sand)
      .step();
    b.hull(
      [
        [4, 5, 0.6, 0],
        [4, 5, 0.6, 2.4],
        [2.6, 3.6, 0.5, 3.1],
      ],
      [4.6, 0, 2.4],
    ).step();
    b.box([2.2, 1.9, 0.3], [4.6, 0.15, -0.05], PAINT.black).stripe(1.8, 1, [4.6, 3.12, 2.4]);
    b.crates(3.6, -3.4, 2, 1)
      .tube([3.2, 0.2, -1.4], [3, 1.6, -1.6], 0.14, PAINT.sand)
      .tube([3, 1.6, -1.6], [2, 2, -2.4], 0.1, PAINT.sand);
  },
  barracks(b) {
    b.footing(17, 7.5);
    for (const [x, w] of [
      [-5.5, 5],
      [0, 5.8],
      [5.5, 5],
    ] as const) {
      b.hull(
        [
          [w, 6, 0.3, 0],
          [w, 6.4, 0.3, 1.1],
          [w, 5.8, 0.3, 2.2],
          [w, 3.6, 0.3, 3.7],
        ],
        [x, 0, 0.1],
      ).step();
    }
    b.door(-5.6, -3.1, 1.6, 2).door(5.6, -3.1, 1.6, 2);
    b.box([3.2, 0.45, 0.3], [0, 1.5, -3.02], PAINT.glass).step();
    for (const x of [-6.6, -5.4, -4.2, 4.2, 5.4]) b.vent(x, 3.65, 0.4, 0.7);
    b.stripe(4.4, 1.4, [0, 3.72, 0.1]);
    b.sacks(-2.9, -3.8, 1.6).sacks(2.9, -3.8, 1.6);
  },
  armoury(b) {
    b.footing(10, 9);
    b.hull([
      [8.4, 7.4, 1.4, 0],
      [9, 8, 1.5, 0.8],
      [9, 8, 1.5, 3.9],
      [7.4, 6.4, 1.3, 5],
    ]).step();
    b.box([3.4, 3.2, 0.5], [0.8, 0.15, -3.9], PAINT.trim)
      .box([2.6, 2.7, 0.56], [0.8, 0.16, -3.94], PAINT.black)
      .step();
    b.box([0.3, 2.7, 1.5], [2.4, 0.16, -4.2], PAINT.deep, 0.9);
    b.stripe(3.6, 1.6, [-1, 5.02, 0.6]).vent(2, 5, 1.4, 1.2).step();
    b.crates(-3.4, -4.3, 2, 1, [PAINT.sand, PAINT.deep]).sacks(4, -4.1, 1.4);
  },
  motor_pool(b) {
    b.footing(16, 12);
    b.hull([
      [15, 10.4, 0.8, 0],
      [15, 10.4, 0.8, 3],
      [13.6, 10.2, 0.8, 3.7],
    ]).step();
    b.hull(
      [
        [14, 10.6, 0.5, 3.6],
        [8, 10.6, 0.5, 4.7],
        [2.4, 10.6, 0.5, 5.2],
      ],
      [0, 0, 0],
      PAINT.deep,
    ).step();
    for (const x of [-3.5, 3.5]) b.box([5.6, 3, 0.3], [x, 0.15, -5.2], PAINT.trim);
    for (let i = 0; i < 5; i++)
      b.box([5, 0.44, 0.4], [-3.5, 0.2 + 0.52 * i, -5.24], PAINT.pale, 0, i % 2 ? 0.75 : 0.62);
    b.box([5, 2.6, 0.4], [3.5, 0.18, -5.22], PAINT.black)
      .box([5, 0.7, 0.5], [3.5, 2.2, -5.24], PAINT.pale, 0, 0.7)
      .step();
    b.stripe(5, 1.4, [0, 5.22, 1])
      .vent(-4.6, 4.3, 2, 1.1)
      .vent(4.6, 4.3, 2, 1.1)
      .box([0.9, 1.7, 0.8], [7.4, 0.1, -5.6], PAINT.sand);
    for (const z of [-1.6, 0]) b.tube([7.5, 0.95, z], [8, 0.95, z], 0.8, PAINT.rubber, 12);
  },
  tank_works(b) {
    b.footing(20, 17);
    b.hull([
      [18.6, 15, 1.6, 0],
      [18.6, 15, 1.6, 4.4],
      [16.4, 13, 1.5, 5.6],
    ]).step();
    b.hull(
      [
        [13.4, 14.8, 1.4, 5.3],
        [13.4, 14.8, 1.4, 7.6],
        [10.4, 12, 1.2, 9],
      ],
      [0, 0, 0],
      PAINT.deep,
    ).step();
    b.box([9.6, 7, 0.8], [0, 0.15, -7.4], PAINT.trim).step();
    for (const x of [-2.15, 2.15]) b.box([4.1, 6.2, 0.86], [x, 0.16, -7.46], PAINT.olive, 0, 1.15);
    for (const x of [-2.15, 2.15])
      for (const y of [1.6, 3.4, 5.2]) b.box([4.1, 0.16, 0.95], [x, y, -7.46], PAINT.trim);
    b.step();
    b.box([0.7, 0.7, 6], [-2.6, 7.9, -7.6], PAINT.sand)
      .box([0.7, 0.7, 6], [2.6, 7.9, -7.6], PAINT.sand)
      .box([6.4, 0.6, 1], [0, 8, -9.6], PAINT.sand)
      .step();
    for (const x of [-6.4, 6.4])
      b.tube([x, 5, 5], [x, 11.6, 5], 1.05, PAINT.deep, 10, 0.85).tube(
        [x, 11.4, 5],
        [x, 11.9, 5],
        1,
        PAINT.trim,
        10,
      );
    b.step();
    b.stripe(6.4, 2, [0, 9.02, 1.6]).vent(-2.6, 8.95, -2, 1.5).vent(2.6, 8.95, -2, 1.5);
    b.vent(-8, 4.9, -1, 1.2).vent(8, 4.9, -1, 1.2).crates(6.4, -7.9, 2, 2);
  },
  drone_hangar(b) {
    b.footing(14, 13);
    for (let i = 0; i < 4; i++) {
      const z = 4.4 - 2.9 * i;
      b.hull(
        [
          [12.4, 2.8, 0.2, 0],
          [12.8, 2.8, 0.2, 1.6],
          [10.6, 2.8, 0.2, 3.6],
          [5.6, 2.8, 0.2, 5],
        ],
        [0, 0, z],
        i % 2 ? PAINT.deep : PAINT.olive,
      ).step();
    }
    b.hull(
      [
        [9.6, 0.4, 0.05, 0.15],
        [9.8, 0.4, 0.05, 1.5],
        [8, 0.4, 0.05, 3],
        [4.4, 0.4, 0.05, 4],
      ],
      [0, 0, -5.72],
      PAINT.black,
    ).step();
    b.stripe(3, 1.4, [0, 5.02, 4.2]);
    const rail = new THREE.BoxGeometry(0.9, 0.4, 10).rotateX(0.33);
    b.put(rail, PAINT.sand, [0, 6.6, -1.4])
      .tube([0, 4.9, -5], [0, 7.8, -5], 0.2)
      .tube([0, 4.9, 1.6], [0, 5.6, 1.6], 0.2)
      .step();
    b.put(new THREE.BoxGeometry(5.4, 0.16, 1.1).rotateX(0.33), PAINT.pale, [0, 7.6, -2.8]);
    b.put(new THREE.BoxGeometry(0.7, 0.6, 3.4).rotateX(0.33), PAINT.deep, [0, 7.7, -3]);
    b.put(new THREE.BoxGeometry(2, 0.12, 0.7).rotateX(0.33), PAINT.pale, [0, 7.3, -1.4]);
  },
  laboratory(b) {
    b.footing(11, 11);
    b.hull([
      [9.4, 9.2, 1.2, 0],
      [9.6, 9.4, 1.2, 2.9],
      [8.8, 8.6, 1.2, 3.2],
    ]).step();
    b.hull(
      [
        [8.2, 8, 1.4, 3.1],
        [8.2, 8, 1.4, 5.4],
        [6.6, 6.4, 1.1, 6.2],
      ],
      [0, 0, 0],
      PAINT.deep,
    ).step();
    b.door(-1.8, -4.6, 1.5, 2.1).box([3.2, 0.5, 0.3], [1.8, 4.2, -3.98], PAINT.glass).step();
    const dome = new THREE.SphereGeometry(2.7, 16, 8, 0, 2 * Math.PI, 0, Math.PI / 2 + 0.25);
    b.tube([0.4, 6, 0.4], [0.4, 6.7, 0.4], 2.5, PAINT.trim, 14);
    b.add(dome.translate(0.4, 6.9, 0.4), PAINT.pale);
    b.step();
    for (const z of [-2.4, -1, 0.4, 1.8])
      b.tube([4.9, 0.2, z], [4.9, 2.6, z], 0.34, PAINT.steel).tube(
        [4.9, 2.5, z],
        [3.6, 4.4, z],
        0.24,
        PAINT.steel,
      );
    b.stripe(1.6, 1.4, [-2.2, 6.22, -2]).vent(-2.2, 6.15, 2);
  },
  sentry_gun(b) {
    b.footing(3, 3);
    b.hull(
      [
        [2.2, 2.2, 0.5, 0],
        [1.9, 1.9, 0.5, 0.7],
        [1.2, 1.2, 0.3, 1.3],
      ],
      [0, 0, 0],
      PAINT.deep,
    ).step();
    b.hull([
      [1.4, 1.8, 0.3, 1.3],
      [1.9, 2.4, 0.4, 1.7],
      [1.7, 2.2, 0.4, 2.4],
      [1.1, 1.4, 0.3, 2.7],
    ]).step();
    for (const x of [-0.35, 0.35])
      b.tube([x, 2.05, -0.9], [x, 2.05, -3.3], 0.13, PAINT.steel).tube(
        [x, 2.05, -2.9],
        [x, 2.05, -3.4],
        0.19,
        PAINT.trim,
      );
    b.stripe(0.8, 0.6, [0, 2.72, 0.2]).box([0.8, 0.8, 1], [1.2, 0.1, 0.9], PAINT.sand);
    b.put(new THREE.SphereGeometry(0.26, 8, 6), PAINT.glass, [0.75, 2.6, -0.8]);
  },
  gun_pit(b, earth) {
    b.box([6.4, 1.7, 6.4], [0, -1.62, 0], PAINT.concrete).step();
    for (let i = 0; i < 14; i++) {
      const turn = ((i + 0.5) / 14) * 2 * Math.PI;
      if (Math.abs(turn - Math.PI) < 0.3) continue;
      const box = new THREE.BoxGeometry(1.75, 1.3, 0.95).rotateY(-turn);
      b.put(
        box,
        i % 3 ? PAINT.sand : PAINT.deep,
        [4 * Math.sin(turn), 0.55, -4 * Math.cos(turn)],
        0.95,
      );
      if (i % 5 === 4) b.step();
    }
    b.tube([0, 0, 0], [0, 0.4, 0], 2, PAINT.steel, 16).step();
    b.box([1.9, 1.2, 2.6], [0, 0.4, 0.3], PAINT.olive)
      .box([0.3, 1.6, 1.6], [-1.05, 0.7, 0], PAINT.deep)
      .box([0.3, 1.6, 1.6], [1.05, 0.7, 0], PAINT.deep)
      .step();
    b.tube([0, 1.6, 1.4], [0, 4.2, -2.9], 0.36, PAINT.olive, 10, 0.26).tube(
      [0, 4.2, -2.9],
      [0, 6.2, -6.2],
      0.24,
      PAINT.steel,
      10,
      0.2,
    );
    b.tube([0, 5.9, -5.7], [0, 6.35, -6.45], 0.36, PAINT.trim, 8).step();
    b.crates(-2.2, 2.4, 1, 1, [PAINT.sand]).stripe(1, 0.8, [0, 1.62, 0.9]);
    mound(earth, 5, 5, 0.6);
  },
  rivet_tower(b) {
    b.footing(5, 5);
    b.hull(
      [
        [4.4, 4.4, 0.8, 0],
        [4.4, 4.4, 0.8, 1],
        [3, 3, 0.6, 1.5],
      ],
      [0, 0, 0],
      PAINT.deep,
    ).step();
    b.mast(0, 0, 1.4, 5.4, 1.9, 1.5).step();
    for (const i of [-1, 1])
      for (const j of [-1, 1])
        b.tube([1.3 * i, 1.3, 1.3 * j], [0.95 * i, 5.5, 0.95 * j], 0.16, PAINT.steel, 6);
    b.step();
    b.hull(
      [
        [2.6, 2.8, 0.5, 5.4],
        [3, 3.2, 0.6, 5.9],
        [2.6, 2.6, 0.6, 7],
      ],
      [0, 0, 0],
      PAINT.sand,
    ).step();
    for (const x of [-0.55, 0.55])
      b.tube([x, 6.4, -1.2], [x, 6.4, -3], 0.17, PAINT.steel).tube(
        [x, 6.4, -2.6],
        [x, 6.4, -3.05],
        0.24,
        PAINT.trim,
      );
    b.stripe(1.4, 1, [0, 7.02, 0.2]).tube([1.7, 5.9, 0.6], [1.7, 6.8, 0.6], 0.55, PAINT.trim, 12);
  },
  hoist(b) {
    b.footing(12, 12);
    b.hull(
      [
        [11, 11, 2.4, 0],
        [11, 11, 2.4, 0.5],
        [9.4, 9.4, 2, 0.8],
      ],
      [0, 0, 0],
      PAINT.deep,
    ).step();
    b.mast(-3.4, 3.4, 0.6, 5.2, 1.6, 1.3).step();
    b.box([1, 0.7, 8.6], [-3.4, 5.1, -0.4], PAINT.sand).box(
      [1.4, 0.9, 1.4],
      [-3.4, 4.9, 3.6],
      PAINT.trim,
    );
    b.tube([-3.4, 5.2, -4.2], [-3.4, 2.6, -4.2], 0.08, PAINT.steel, 6).step();
    b.hull(
      [
        [6, 6, 1.8, 0.8],
        [6, 6, 1.8, 0.95],
      ],
      [1.8, 0, -0.8],
      PAINT.pale,
    ).step();
    b.stripe(1, 4.4, [1.8, 0.96, -0.8]).crates(-3.4, -4.2, 1, 2, [PAINT.sand]).step();
    b.crates(3.4, 3.8, 2, 2, [PAINT.sand]).crates(0.2, 4.2, 1, 1, [PAINT.sand]);
  },
  roost(b, earth) {
    b.footing(5, 5);
    mound(earth, 8.6, 8.6, 0.9);
    b.step();
    for (let i = 0; i < 6; i++) {
      const turn = ((i + 0.5) / 6) * 2 * Math.PI;
      const [x, z] = [Math.sin(turn), Math.cos(turn)];
      b.tube([4 * x, -0.4, 4 * z], [3.4 * x, 3.4, 3.4 * z], 0.3, PAINT.pale, 7);
      b.tube([3.4 * x, 3.3, 3.4 * z], [0.7 * x, 5.9, 0.7 * z], 0.22, PAINT.pale, 7);
      if (i % 2) b.step();
    }
    for (let i = 0; i < 6; i++) {
      const turn = (i / 6) * 2 * Math.PI;
      const [x, z] = [2.5 * Math.sin(turn), 2.5 * Math.cos(turn)];
      b.tube([x, 4.2, z], [x, 2.7, z], 0.34, PAINT.trim, 7);
    }
    b.step();
    b.put(new THREE.SphereGeometry(0.9, 10, 7), PAINT.deep, [0, 5.2, 0]);
  },
  watchtower(b) {
    b.footing(4, 4);
    b.mast(0, 0, 0, 7.4, 1.6, 1.1).step();
    for (const i of [-1, 1])
      for (const j of [-1, 1])
        b.tube([1.6 * i, 0, 1.6 * j], [1.1 * i, 7.4, 1.1 * j], 0.17, PAINT.deep, 6);
    b.step();
    b.hull([
      [2.8, 2.8, 0.7, 7.2],
      [3.8, 3.8, 1, 7.9],
      [3.8, 3.8, 1, 8.3],
    ]).step();
    b.hull(
      [
        [3.5, 3.5, 0.9, 8.3],
        [3.5, 3.5, 0.9, 9],
      ],
      [0, 0, 0],
      PAINT.glass,
    ).step();
    b.hull(
      [
        [4.1, 4.1, 1.1, 9],
        [4.1, 4.1, 1.1, 9.3],
        [2.8, 2.8, 0.7, 10],
      ],
      [0, 0, 0],
      PAINT.deep,
    );
    b.stripe(1.4, 1.2, [0, 10.02, 0.2]).tube([0.9, 10, -0.8], [0.9, 10.5, -1.4], 0.32, PAINT.pale);
  },
  tank_traps(b) {
    for (const [i, x] of [-3, 0, 3].entries()) {
      const wedge = new THREE.CylinderGeometry(0.35, 1.7, 2.1, 4).rotateY(Math.PI / 4);
      b.put(wedge, PAINT.concrete, [x, 0.75, 0.3 * ((i % 2) * 2 - 1)], 0.95);
      b.tube([x, 1.2, 0], [x - 0.5, 2.5, -1.9], 0.17, PAINT.steel, 5, 0.05).step();
    }
  },
};

/** Earth that was thrown up against it. */
function mound(earth: Builder, rx: number, rz: number, high: number): void {
  const heap = new THREE.CylinderGeometry(0.72, 1.25, 1, 18, 1, true).scale(rx, high + 0.5, rz);
  earth.earth(heap.translate(0, high / 2 - 0.25, 0));
  earth.step();
}

/** For a kind that nobody has given a look: a block of the size that it has. */
function plain({ width_cm, depth_cm, height_cm }: StructureKind): Look {
  const [w, d, h] = [width_cm / 100, depth_cm / 100, height_cm / 100];
  const cut = Math.min(w, d) / 8;
  return (b) => {
    b.footing(w, d);
    const walls: Ring[] = [
      [w * 0.92, d * 0.92, cut, 0],
      [w * 0.92, d * 0.92, cut, h * 0.75],
      [w * 0.74, d * 0.74, cut, h],
    ];
    b.hull(walls).step();
    b.stripe(w * 0.3, d * 0.2, [0, h + 0.02, 0]);
  };
}

/** Whether a kind has a look of its own here. */
export const hasBlocks = (name: string): boolean => name in LOOKS;

/** `team` is the colour of whoever had it built. */
export function buildingModel(kind: StructureKind, team: number): StructureModel {
  const [solid, earth] = [new BlockBuilder(team), new Builder()];
  solid.step();
  earth.step();
  // Below the ground, because no part of a model can be empty.
  mound(earth, 0.01, 0.01, 0.01);
  (LOOKS[kind.name] ?? plain(kind))(solid, earth);
  solid.step();
  earth.step();
  return { solid: solid.finish(["color"]), earth: earth.finish(["soil", "cover"]) };
}
