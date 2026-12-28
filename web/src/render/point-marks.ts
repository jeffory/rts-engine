/** The rings round the points of a match, and where the chosen buildings send new units. */

import * as THREE from "three";
import type { PointView } from "../match/stand.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashesAlong } from "./dashes.ts";
import { dashShape, GroundMarks, ringShape } from "./ground-marks.ts";
import { GroundPaint, paintMaterial } from "./ground-paint.ts";
import { ringOf, type Stretch } from "./point-ring.ts";

const COLOURS: Readonly<Record<Stretch["colour"], number>> = {
  pale: 0xf6f1e2,
  amber: 0xffb52e,
  red: 0xff7146,
};
/** Below the ring, so that it can be read on light sand too. */
const EDGE = { hex: 0x130f09, light: 0.34 };
const [WIDE_M, EDGE_M] = [0.34, 0.16];
/** Of a ring with teeth, and of one that is only dashes. */
const [TEETH, TOOTH_M, DASHES, DASH] = [30, 1, 30, 0.4];
/** Across the ring, where the part that is taken already ends. */
const FRONT = { inside: 1.1, outside: 0.5, half: 0.006 };
/** Enough for an edge, a ring and its teeth. */
const MOST_CORNERS = 1200;
const BLINK_S = 0.4;
/** Steps in which it fills up. */
const STEPS = 90;
/** Craters change the ground, so one ring after the other is made again. */
const RENEW_S = 0.4;

const [GAP_M, OURS] = [1.7, 0xf2ead2];

interface Spot {
  x: number;
  z: number;
}

interface Rally {
  from: Spot;
  to: Spot;
}

export class PointMarks {
  readonly object = new THREE.Group();
  readonly #ground: TerrainField;
  readonly #paint = paintMaterial();
  readonly #rings: { figure: GroundPaint; drawn: string }[] = [];
  readonly #way: GroundMarks;
  readonly #end: GroundMarks;
  #points: readonly PointView[] = [];
  #rallies: readonly Rally[] = [];
  #seconds = 0;
  #renewed = 0;

  constructor(ground: TerrainField) {
    this.#ground = ground;
    this.#way = new GroundMarks(dashShape(), ground, 1024, 0.85);
    this.#end = new GroundMarks(ringShape(0.78, 1), ground, 16, 0.95);
    this.object.add(this.#way.object, this.#end.object);
    this.#add();
  }

  /** What there is now. Without points it is no match. */
  show(points: readonly PointView[], rallies: readonly Rally[]): void {
    this.#points = points;
    this.#rallies = rallies;
    while (this.#rings.length < points.length) this.#add();
    this.#rings.forEach(({ figure }, i) => {
      figure.mesh.visible = i < points.length;
    });
  }

  /** Call once per drawn frame. */
  frame(seconds: number): void {
    this.#seconds += seconds;
    const bright = this.#seconds % (2 * BLINK_S) < BLINK_S;
    const turn = Math.floor(this.#seconds / RENEW_S);
    const old = turn === this.#renewed ? -1 : turn % Math.max(1, this.#points.length);
    this.#renewed = turn;
    this.#points.forEach((point, i) => {
      const ring = this.#rings[i];
      if (!ring) return;
      const { name, owner, taker, share, foughtOver } = point;
      const filled = Math.round(share * STEPS);
      const drawn = `${name} ${owner} ${taker} ${taker && filled} ${foughtOver && bright}`;
      if (drawn === ring.drawn && i !== old) return;
      ring.drawn = drawn;
      this.#draw(ring.figure, point, bright);
    });
    this.#showRallies();
  }

  #add(): void {
    const figure = new GroundPaint(this.#ground, this.#paint, MOST_CORNERS);
    this.#rings.push({ figure, drawn: "" });
    this.object.add(figure.mesh);
  }

  #draw(figure: GroundPaint, point: PointView, bright: boolean): void {
    const { x, z, radius: outer, taker, share, foughtOver } = point;
    const [middle, inner] = [[x, z] as const, outer - WIDE_M];
    figure.start();
    figure.arc(middle, inner - EDGE_M, outer + EDGE_M, 0, 1, EDGE);
    for (const { whose, from, to, colour, light } of ringOf(point, bright)) {
      const paint = { hex: COLOURS[colour], light };
      if (whose) figure.arc(middle, inner, outer, from, to, paint);
      const [parts, wide] = whose ? [TEETH, 0.72 / TEETH] : [DASHES, DASH / DASHES];
      for (let i = 0; i < parts; i++) {
        const at = (i + 0.5) / parts;
        if (at < from || at > to) continue;
        if (whose === "theirs") figure.tooth(middle, inner, inner - TOOTH_M, at, wide, paint);
        if (!whose) figure.arc(middle, inner, outer, at - wide / 2, at + wide / 2, paint);
      }
    }
    if (taker && !foughtOver) {
      const paint = { hex: COLOURS[taker === "ours" ? "amber" : "red"], light: 1 };
      const { inside, outside, half } = FRONT;
      figure.arc(middle, inner - inside, outer + outside, share - half, share + half, paint);
    }
    figure.finish(middle, outer);
  }

  #showRallies(): void {
    this.#way.start();
    this.#end.start();
    const ends = new Set<string>();
    for (const { from, to } of this.#rallies) {
      const line: [number, number][] = [
        [from.x, from.z],
        [to.x, to.z],
      ];
      for (const { x, z, heading } of dashesAlong(line, GAP_M)) {
        this.#way.add(x, z, heading, 0.16, 0.9, OURS);
      }
      // Most of them send everybody to one place.
      const end = `${to.x} ${to.z}`;
      if (!ends.has(end)) this.#end.add(to.x, to.z, 0, 1.2, 1.2, OURS);
      ends.add(end);
    }
    this.#way.finish();
    this.#end.finish();
  }
}
