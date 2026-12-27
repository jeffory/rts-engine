/**
 * What a structure looks like, made from its size and openings in the data: log
 * walls with slits where the ports are, a door, and a log roof under earth and
 * sandbags. The front is towards -z.
 */

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Opening, StructureKind } from "../sim/module.ts";
import { hash, layeredNoise } from "../terrain/noise.ts";

const LOG_M = 0.155;
/** The middle of the outer walls is this far outside those in the data. */
const OUT_M = 0.2;
const SLIT_WIDTH_M = 0.9;
/** Logs with their middle this close to the height of the ports leave gaps. */
const SLIT_REACH_M = 0.3;
const DOOR_WIDTH_M = 1.1;
const DOOR_HEIGHT_M = 1.75;
const PLANK_M = 0.3;
/** How far the walls go into the ground, which is not quite level. */
const FOOT_M = 0.7;

const TIMBER = new THREE.Color(0.21, 0.155, 0.105);
const CUT_WOOD = new THREE.Color(0.36, 0.27, 0.17);
const BURLAP = new THREE.Color(0x7f7359);
const DARKNESS = new THREE.Color(0.006, 0.005, 0.004);
const IRON = new THREE.Color(0.05, 0.045, 0.04);

/** Part of a model that shares one material. */
export interface Piece {
  geometry: THREE.BufferGeometry;
  /** How much of the index is in use after each step of the work. */
  ends: number[];
}

export interface StructureModel {
  /** For a material with vertex colours. */
  solid: Piece;
  /** For the material of the ground. */
  earth: Piece;
}

/** How much of a piece to draw when a share of the work has been done. */
export function drawnAt({ ends }: Piece, done: number): number {
  const step = Math.floor(Math.min(1, Math.max(0, done)) * (ends.length - 1));
  return ends[step] ?? 0;
}

/** `gaps` are the middles of the slits, and `door` is that of the door if it is here. */
type Wall = { length: number; out: number; turn: number; gaps: number[]; door?: number };

/** `open` is without the roof, so that one looks into it. */
export function structureModel(kind: StructureKind, open = false): StructureModel {
  const [solid, earth] = [new Builder(), new Builder()];
  const next = () => {
    solid.step();
    earth.step();
  };
  const [hx, hz] = [kind.width_cm / 200 + OUT_M, kind.depth_cm / 200 + OUT_M];
  const top = kind.height_cm / 100;
  const slits = kind.port_height_cm / 100;
  const walls = wallsOf(kind, hx, hz);
  next();

  const entrance = walls.find(({ door }) => door !== undefined);
  earth.earth(skirt(hx, hz, entrance));
  next();
  for (const x of [-hx, hx]) {
    for (const z of [-hz, hz]) solid.log([x, -FOOT_M, z], [x, top, z], LOG_M * 1.25, TIMBER);
    next();
  }
  if (open) solid.planks(hx - 0.2, hz - 0.2);
  else {
    // Fills the inside, and is only seen through the slits and the door.
    const inside = new THREE.BoxGeometry(2 * hx - 0.5, top + FOOT_M, 2 * hz - 0.5);
    solid.add(inside.translate(0, (top - FOOT_M) / 2, 0), DARKNESS);
  }

  const courses = Math.round((top + FOOT_M) / (2 * LOG_M * 0.93));
  for (let i = 0; i < courses; i++) {
    const y = -FOOT_M + ((i + 0.5) * (top + FOOT_M)) / courses;
    for (const wall of walls) {
      const slit = Math.abs(y - slits) < SLIT_REACH_M;
      const gaps = slit ? wall.gaps.map((at) => ({ at, width: SLIT_WIDTH_M })) : [];
      if (wall.door !== undefined && y < DOOR_HEIGHT_M) {
        gaps.push({ at: wall.door, width: DOOR_WIDTH_M });
      }
      for (const [from, to] of between(wall.length, gaps)) solid.along(wall, from, to, y);
    }
    if (y > 0) next();
  }
  for (const wall of walls) {
    for (const at of wall.gaps) solid.frame(wall, at, slits);
    next();
  }
  if (entrance) solid.doorway(entrance, DOOR_WIDTH_M, DOOR_HEIGHT_M);
  next();

  if (!open) {
    // The roof: logs from front to back that stick out, then earth on top.
    const count = Math.round((2 * hx + 0.7) / (2 * LOG_M));
    for (let i = 0; i < count; i++) {
      const x = ((i + 0.5) / count - 0.5) * (2 * hx + 0.7);
      const [front, back] = [0.42 + 0.2 * hash(i, 3), 0.3 + 0.2 * hash(i, 5)];
      solid.log([x, top + 0.1, -hz - front], [x, top + 0.1, hz + back], LOG_M, TIMBER);
      if (i % 5 === 4) next();
    }
    earth.earth(roof(hx, hz, top + 0.18));
    next();
    solid.pipe(hx * 0.5, top + 0.4, hz * 0.45);
  }

  // Bags along the walls without the door, and around the edge of the roof.
  for (const wall of walls.filter((wall) => wall !== entrance)) {
    for (let row = 0; row < 3; row++) {
      const half = wall.length / 2 + 0.25 - 0.18 * row;
      solid.bags(wall, -half, half, 0.42 - 0.1 * row, 0.1 + 0.2 * row, row);
    }
    next();
  }
  for (const wall of open ? [] : walls) {
    const half = wall.length / 2 + 0.05;
    solid.bags(wall, -half, half, -0.02, top + 0.36, 7);
    solid.bags(wall, -half + 0.3, half - 0.3, -0.12, top + 0.55, 8);
    next();
  }
  return { solid: solid.finish(["color"]), earth: earth.finish(["soil", "cover"]) };
}

/** Front, right, back, left. Each is seen from outside, its left at the start. */
function wallsOf(
  { ports, door }: StructureKind,
  hx: number,
  hz: number,
): [front: Wall, right: Wall, back: Wall, left: Wall] {
  const wall = (length: number, out: number, turn: number, [right, front]: number[]): Wall => {
    const here = ([, , r, f]: Opening) => r === right && f === front;
    // Along the wall, to the right for someone who looks out.
    const along = ([x, z]: Opening) => (x * (front ?? 0) - z * (right ?? 0)) / 100;
    const gaps = ports.filter(here).map(along);
    return { length, out, turn, gaps, ...(door && here(door) && { door: along(door) }) };
  };
  return [
    wall(2 * hx, hz, 0, [0, 1]),
    wall(2 * hz, hx, 1, [1, 0]),
    wall(2 * hx, hz, 2, [0, -1]),
    wall(2 * hz, hx, 3, [-1, 0]),
  ];
}

/** What is left of a wall when gaps have been cut out of it. */
function between(
  length: number,
  gaps: readonly { at: number; width: number }[],
): [from: number, to: number][] {
  const parts: [number, number][] = [];
  let from = -length / 2;
  for (const { at, width } of [...gaps].sort((a, b) => a.at - b.at)) {
    parts.push([from, at - width / 2]);
    from = at + width / 2;
  }
  parts.push([from, length / 2]);
  return parts.filter(([a, b]) => b - a > 0.05);
}

type Point = [x: number, y: number, z: number];

/** From a place along a wall and a distance in front of it to a point. */
function onWall({ out, turn }: Wall, along: number, before: number, y: number): Point {
  const away = out + before;
  if (turn === 0) return [along, y, -away];
  if (turn === 1) return [away, y, along];
  return turn === 2 ? [-along, y, away] : [-away, y, -along];
}

/** Earth thrown up against the walls, but not in front of the door. */
function skirt(hx: number, hz: number, entrance: Wall | undefined): THREE.BufferGeometry {
  const rings = [
    { out: 1.15, y: -FOOT_M },
    { out: 0.7, y: 0.06 },
    { out: 0.02, y: 0.42 },
  ];
  const around: [number, number, number, number][] = [];
  const side = (count: number, at: (t: number) => [number, number, number, number]) => {
    for (let i = 0; i < count; i++) around.push(at(i / count));
  };
  const [w, d] = [Math.ceil(2 * hx), Math.ceil(2 * hz)];
  const even = (t: number, half: number) => (2 * t - 1) * half;
  side(w, (t) => [even(t, hx), -hz, t === 0 ? -1 : 0, -1]);
  side(d, (t) => [hx, even(t, hz), 1, t === 0 ? -1 : 0]);
  side(w, (t) => [-even(t, hx), hz, t === 0 ? 1 : 0, 1]);
  side(d, (t) => [-hx, -even(t, hz), -1, t === 0 ? 1 : 0]);
  const points: number[] = [];
  for (const { out, y } of rings) {
    for (const [x, z, ox, oz] of around) {
      const lump = (hash(Math.round(x * 9), Math.round(z * 9 + out * 5)) - 0.5) * 0.16;
      const [dx, , dz] = entrance ? onWall(entrance, entrance.door ?? 0, 0, 0) : [x, 0, z];
      const across = entrance && entrance.turn % 2 === 1 ? z - dz : x - dx;
      const outside = entrance && entrance.turn % 2 === 1 ? x * dx : z * dz;
      const here =
        entrance && outside > entrance.out ** 2 - 0.01 && Math.abs(across) < DOOR_WIDTH_M;
      const door = here ? 0.4 : 0;
      points.push(x + ox * (out + lump), y > 0 ? y + lump * 0.8 - door : y, z + oz * (out + lump));
    }
  }
  const index: number[] = [];
  for (let ring = 0; ring < rings.length - 1; ring++) {
    for (let i = 0; i < around.length; i++) {
      const [a, b] = [ring * around.length + i, ring * around.length + ((i + 1) % around.length)];
      const [c, d] = [a + around.length, b + around.length];
      index.push(a, c, b, b, c, d);
    }
  }
  return surface(points, index);
}

/** A flat heap that covers the roof up to the bags along its edge. */
function roof(hx: number, hz: number, y: number): THREE.BufferGeometry {
  const [w, d] = [Math.ceil(hx * 3), Math.ceil(hz * 3)];
  const points: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= d; j++) {
    for (let i = 0; i <= w; i++) {
      const [u, v] = [(2 * i) / w - 1, (2 * j) / d - 1];
      const edge = (1 - u ** 4) * (1 - v ** 4);
      const lump = layeredNoise(i * 0.55, j * 0.55 + 31, 2) - 0.4;
      points.push(u * (hx + 0.1), y + edge * (0.42 + 0.3 * lump), v * (hz + 0.1));
      if (i === w || j === d) continue;
      const a = j * (w + 1) + i;
      index.push(a, a + w + 1, a + 1, a + 1, a + w + 1, a + w + 2);
    }
  }
  return surface(points, index);
}

function surface(points: number[], index: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Collects shapes into one, and remembers how far it had come at each step. */
export class Builder {
  readonly #shapes: THREE.BufferGeometry[] = [];
  readonly #ends: number[] = [];
  #length = 0;

  /** Ends a step of the work. */
  step(): void {
    this.#ends.push(this.#length);
  }

  finish(attributes: readonly string[]): Piece {
    for (const shape of this.#shapes) {
      for (const name of Object.keys(shape.attributes)) {
        if (!["position", "normal", ...attributes].includes(name)) shape.deleteAttribute(name);
      }
    }
    return { geometry: mergeGeometries(this.#shapes), ends: this.#ends };
  }

  add(shape: THREE.BufferGeometry, colour: THREE.Color, shade = 1): void {
    const count = shape.getAttribute("position").count;
    // The same layout as the timber in trenches, so they share a shader.
    const colours = new Uint8Array(count * 4);
    const bytes = [colour.r, colour.g, colour.b].map((v) => Math.min(255, v * shade * 255));
    for (let i = 0; i < count; i++) colours.set([...bytes, 255], i * 4);
    shape.setAttribute("color", new THREE.BufferAttribute(colours, 4, true));
    this.#push(shape);
  }

  /** Freshly dug, for the material of the ground. */
  earth(shape: THREE.BufferGeometry): void {
    const count = shape.getAttribute("position").count;
    const soil = new Uint8Array(count * 4);
    for (let i = 0; i < count; i++) soil[i * 4] = 170 + 60 * hash(i, 77);
    shape.setAttribute("soil", new THREE.BufferAttribute(soil, 4, true));
    shape.setAttribute("cover", new THREE.BufferAttribute(new Uint8Array(count * 4), 4, true));
    this.#push(shape);
  }

  #push(shape: THREE.BufferGeometry): void {
    this.#shapes.push(shape);
    this.#length += shape.getIndex()?.count ?? 0;
  }

  /** A round log with pale ends. */
  log(from: Point, to: Point, radius: number, colour: THREE.Color): void {
    const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
    const way = b.clone().sub(a);
    const length = way.length();
    const turn = new THREE.Quaternion().setFromUnitVectors(UP, way.normalize());
    const seed = Math.round(a.x * 97 + a.y * 53 + a.z * 31);
    const place = new THREE.Matrix4().compose(a.add(b).multiplyScalar(0.5), turn, ONE);
    const bark = new THREE.CylinderGeometry(radius * 0.94, radius, length, 7, 1, true);
    this.add(bark.applyMatrix4(place), colour, 0.8 + 0.55 * hash(seed, 1));
    for (const end of [1, -1]) {
      const cut = new THREE.CircleGeometry(radius * 0.97, 7).rotateX((-end * Math.PI) / 2);
      this.add(cut.translate(0, (end * length) / 2, 0).applyMatrix4(place), CUT_WOOD);
    }
  }

  along(wall: Wall, from: number, to: number, y: number): void {
    const past = 0.16 + 0.1 * hash(Math.round(y * 50), wall.turn);
    const half = wall.length / 2 - 0.01;
    const [a, b] = [from < -half ? from - past : from, to > half ? to + past : to];
    this.log(onWall(wall, a, 0, y), onWall(wall, b, 0, y), LOG_M, TIMBER);
  }

  #beam(wall: Wall, along: number, before: number, y: number, size: Point): void {
    const beam = new THREE.BoxGeometry(...size).rotateY((-wall.turn * Math.PI) / 2);
    const seed = Math.round(along * 31 + y * 17) + wall.turn;
    this.add(beam.translate(...onWall(wall, along, before, y)), TIMBER, 1.1 + 0.5 * hash(seed, 2));
  }

  /** A floor, this far to each side of the middle. */
  planks(halfWidth: number, halfDepth: number): void {
    const count = Math.round((2 * halfDepth) / PLANK_M);
    const wide = (2 * halfDepth) / count;
    // One would see the sky between them, as there is no ground in here.
    const below = new THREE.BoxGeometry(2 * halfWidth, 0.02, 2 * halfDepth);
    this.add(below.translate(0, -0.02, 0), DARKNESS);
    for (let i = 0; i < count; i++) {
      // No plank is as long as the room.
      const cut = (hash(i, 11) - 0.5) * halfWidth;
      for (const [from, to] of [
        [-halfWidth, cut],
        [cut, halfWidth],
      ] as const) {
        const plank = new THREE.BoxGeometry(to - from - 0.02, 0.05, wide - 0.025);
        plank.translate((from + to) / 2, 0.02, (i + 0.5) * wide - halfDepth);
        this.add(plank, TIMBER, 0.95 + 0.6 * hash(i, to > cut ? 9 : 10));
      }
    }
  }

  /** Squared timber around a slit. */
  frame(wall: Wall, at: number, y: number): void {
    const [high, wide] = [SLIT_REACH_M * 0.86, SLIT_WIDTH_M / 2];
    this.#beam(wall, at, 0.1, y + high + 0.02, [2 * wide + 0.5, 0.18, 0.3]);
    this.#beam(wall, at, 0.12, y - high, [2 * wide + 0.4, 0.12, 0.36]);
    for (const side of [-wide, wide]) this.#beam(wall, at + side, 0.08, y, [0.14, 2 * high, 0.26]);
  }

  doorway(wall: Wall, width: number, height: number): void {
    const at = wall.door ?? 0;
    for (const side of [-1, 1]) {
      this.#beam(wall, at + (side * width) / 2, 0.1, height / 2 - 0.2, [0.17, height + 0.4, 0.3]);
    }
    this.#beam(wall, at, 0.12, height + 0.05, [width + 0.55, 0.2, 0.36]);
  }

  /** A row of sandbags along a wall, from one place on it to another. */
  bags(wall: Wall, from: number, to: number, before: number, y: number, seed: number): void {
    const count = Math.max(1, Math.round((to - from) / 0.56));
    for (let i = 0; i < count; i++) {
      const along = from + ((i + 0.5 + (seed % 2 ? 0.25 : -0.05)) * (to - from)) / count;
      const luck = (n: number) => hash(i * 7 + seed * 13 + wall.turn * 101, n);
      this.bag(
        onWall(wall, along, before + (luck(1) - 0.5) * 0.1, y),
        (-wall.turn * Math.PI) / 2 + (luck(2) - 0.5) * 0.35,
        0.8 + 0.5 * luck(3),
      );
    }
  }

  bag(at: Point, turn: number, shade: number): void {
    const bag = new THREE.SphereGeometry(0.5, 7, 5);
    // Bulges out to the corners, like a pillow.
    const position = bag.getAttribute("position");
    for (let i = 0; i < position.count; i++) {
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
      const full = (v: number) => Math.sign(v) * Math.sqrt(Math.abs(v) * 2) * 0.5;
      position.setXYZ(i, full(x) * 0.62, full(y) * 0.23, full(z) * 0.36);
    }
    bag.computeVertexNormals();
    this.add(bag.rotateY(turn).translate(...at), BURLAP, shade);
  }

  pipe(x: number, y: number, z: number): void {
    const pipe = new THREE.CylinderGeometry(0.09, 0.09, 0.9, 8).translate(x, y + 0.35, z);
    const cap = new THREE.ConeGeometry(0.2, 0.14, 8).translate(x, y + 0.88, z);
    this.add(pipe, IRON);
    this.add(cap, IRON, 1.4);
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
