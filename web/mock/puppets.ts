/** Those who play the parts on the mock page. No simulation tells them what to do. */

import type { Frame } from "../src/sim/interpolator.ts";
import { type BattleEvent, Gun } from "../src/sim/snapshot.ts";

export interface Part {
  x: number;
  z: number;
  /** In radians, clockwise from north. */
  heading: number;
  aim?: number;
  gun?: Gun;
  gunUp?: number;
  rests?: boolean;
  /** Shoots so far to the front in this frame, in metres. */
  shoots?: number;
}

export interface Puppet {
  kind: string;
  weapon?: string;
  /** Its place and what it does at some time, or nothing while it is not there. */
  play: (seconds: number) => Part | undefined;
}

export interface Names {
  kinds: readonly { name: string }[];
  weapons: readonly { name: string }[];
}

/** Fills the frame that the view draws, as the simulation would. */
export class Stage {
  readonly frame: Frame;
  readonly #cast: readonly Puppet[];
  readonly #names: Names;
  readonly #last = new Map<number, Part>();
  /** Everybody gets a new number when they come back. */
  readonly #ids: number[];

  constructor(cast: readonly Puppet[], names: Names) {
    this.#cast = cast;
    this.#names = names;
    this.#ids = cast.map((_, i) => i);
    const many = cast.length;
    const whole = () => new Int32Array(many);
    const real = () => new Float32Array(many);
    this.frame = {
      count: 0,
      ids: whole(),
      unitIds: whole(),
      packed: whole(),
      state: whole(),
      x: real(),
      z: real(),
      heading: real(),
      aim: real(),
      learned: new Map(),
    };
  }

  /** Moves everybody on, and returns what happened. Whoever leaves the stage has died. */
  play(seconds: number, ends: (puppet: Puppet) => "shut down" | "destroyed"): BattleEvent[] {
    const events: BattleEvent[] = [];
    const { frame } = this;
    const there: { id: number; i: number; part: Part }[] = [];
    this.#cast.forEach((puppet, i) => {
      const part = puppet.play(seconds);
      const id = this.#ids[i] ?? i;
      const was = this.#last.get(id);
      if (part) {
        there.push({ id, i, part });
        this.#last.set(id, part);
      } else if (was) {
        this.#last.delete(id);
        this.#ids[i] = id + this.#cast.length;
        const { x, z, heading } = was;
        const [kind, shutDown] = [this.#kind(puppet), ends(puppet) === "shut down"];
        const who = { tick: 0, weapon: 255, entity: id, x, z, owner: 0, kind, heading };
        events.push({ type: "death", ...who, shutDown });
      }
    });
    there.sort((a, b) => a.id - b.id);
    frame.count = there.length;
    there.forEach(({ id, i, part }, slot) => {
      const puppet = this.#cast[i] as Puppet;
      const { x, z, heading, aim = heading, gun = Gun.packed, gunUp = 0, rests, shoots } = part;
      const weapon = this.#weapon(puppet);
      frame.ids[slot] = id;
      frame.unitIds[slot] = i;
      frame.packed[slot] = this.#kind(puppet);
      const up = Math.round(gunUp * 63);
      frame.state[slot] = 100 | (rests ? 1 << 15 : 0) | (weapon << 16) | (up << 24) | (gun << 30);
      [frame.x[slot], frame.z[slot]] = [x, z];
      [frame.heading[slot], frame.aim[slot]] = [heading, aim];
      if (shoots === undefined) return;
      const off = aim + (Math.random() - 0.5) * 0.05;
      const [toX, toZ] = [x + Math.sin(off) * shoots, z - Math.cos(off) * shoots];
      events.push({ type: "shot", tick: 0, weapon, entity: id, x, z, toX, toZ, hit: false });
    });
    return events;
  }

  #kind({ kind }: Puppet): number {
    return this.#names.kinds.findIndex(({ name }) => name === kind);
  }

  #weapon({ weapon }: Puppet): number {
    const found = this.#names.weapons.findIndex(({ name }) => name === weapon);
    return found < 0 ? 255 : found;
  }
}

type Point = readonly [x: number, z: number];

/** A way to walk, by the metres from its start. */
export class Way {
  readonly #points: readonly Point[];
  readonly #far: number[] = [0];

  constructor(points: readonly Point[]) {
    this.#points = points;
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1] ?? [0, 0], points[i] ?? [0, 0]];
      this.#far.push((this.#far[i - 1] ?? 0) + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
  }

  /** Once around an oval. */
  static round([x, z]: Point, across: number, along: number): Way {
    return new Way(
      Array.from({ length: 73 }, (_, i): Point => {
        const turn = (i / 72) * 2 * Math.PI;
        return [x + across * Math.cos(turn), z + along * Math.sin(turn)];
      }),
    );
  }

  get length(): number {
    return this.#far.at(-1) ?? 0;
  }

  at(metres: number): Part {
    const next = Math.max(
      1,
      this.#far.findIndex((far) => far > metres),
    );
    const [a, b] = [this.#points[next - 1] ?? [0, 0], this.#points[next] ?? [0, 0]];
    const from = this.#far[next - 1] ?? 0;
    const t = (metres - from) / Math.max(0.001, (this.#far[next] ?? 0) - from);
    const [x, z] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    return { x, z, heading: Math.atan2(b[0] - a[0], a[1] - b[1]) };
  }

  /** Walks round and round, so many metres behind the first. */
  round(speed: number, behind: number): Puppet["play"] {
    return (seconds) => {
      const gone = seconds * speed - behind;
      return this.at(((gone % this.length) + this.length) % this.length);
    };
  }

  /** Walks to the end, stands there for some time, and walks back. */
  toAndFro(speed: number, behind: number, rests = 2.5): Puppet["play"] {
    const [from, to] = [behind, this.length - 6 + behind];
    const walks = (to - from) / speed;
    return (seconds) => {
      const t = seconds % (2 * (walks + rests));
      const back = t > walks + rests;
      const gone = Math.min(walks, back ? t - walks - rests : t) * speed;
      const part = this.at(back ? to - gone : from + gone);
      return back ? { ...part, heading: part.heading + Math.PI } : part;
    };
  }
}

/** What the data has for the machine gun now. */
const [SETS_UP, PACKS_UP, SHOTS, BETWEEN, RELOADS] = [3, 1.5, 12, 0.1, 0.9];
const BURSTS = 5;

/** Sets the gun up, fires it for some time, packs it up, and begins again. */
export function gunner(x: number, z: number, heading: number, rests: boolean): Puppet["play"] {
  const burst = SHOTS * BETWEEN + RELOADS;
  const fires = BURSTS * burst;
  let last = -1;
  return (seconds) => {
    const t = seconds % (2 + SETS_UP + fires + 1.5 + PACKS_UP);
    const at = { x, z, heading, rests };
    let left = t - 2;
    if (left < 0) return { ...at, rests: false };
    if (left < SETS_UP) return { ...at, gun: Gun.settingUp, gunUp: left / SETS_UP };
    left -= SETS_UP;
    if (left < fires + 1.5) {
      const shot = Math.floor(left / burst) * SHOTS + Math.floor((left % burst) / BETWEEN);
      const shoots = left < fires && left % burst < SHOTS * BETWEEN && shot !== last;
      if (shoots) last = shot;
      return { ...at, gun: Gun.ready, gunUp: 1, ...(shoots && { shoots: 34 }) };
    }
    last = -1;
    return { ...at, gun: Gun.packingUp, gunUp: 1 - (left - fires - 1.5) / PACKS_UP };
  };
}

export const stands =
  (x: number, z: number, heading: number): Puppet["play"] =>
  () => ({ x, z, heading });

/** Is there for some seconds, and then out of the game until the body is gone. */
export const dies =
  (x: number, z: number, heading: number, lives: number): Puppet["play"] =>
  (seconds) =>
    seconds % (lives + 31) < lives ? { x, z, heading } : undefined;
