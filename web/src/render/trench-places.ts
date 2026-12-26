/**
 * Where people in trenches are drawn. The simulation only knows that they are in
 * one. Here those who stay get up on the ledge, at the wall that they look
 * towards, and those on their way keep to the floor between both sides.
 */

import { LEDGE_DEEP_M, LEDGE_M } from "../terrain/timber.ts";
import type { Foot, Ledges } from "./ledges.ts";

/** How far they stand from the foot of the wall, up there. */
export const STANDS_M = 0.36;
/** How far the middle of someone on the floor stays from it, if there is room. */
const [WALKS_M, CRAWLS_M] = [LEDGE_DEEP_M + 0.22, LEDGE_DEEP_M + 0.38];
/** From a wall beside them. */
const CORNER_M = 0.32;
/** Between two of them on the ledge, and the furthest that they make room. */
const [APART_M, MOST_SLIDE_M] = [0.64, 0.9];

const [UP_SECONDS, DOWN_SECONDS] = [0.8, 0.6];
/** How long they have to stand still before they get up, or walk before they get down. */
const [SETTLES_SECONDS, LEAVES_SECONDS] = [0.35, 0.25];
/** Faster than the first they are on their way, in metres per second, until the second. */
const [SETS_OFF, STOPS] = [0.6, 0.35];
/** Nobody is this fast. They were put somewhere else. */
const MOST_SPEED = 25;
/** How fast they are moved aside, in metres per second. */
const SHIFT_RATE = 2.6;
/** How often they ask whether another wall is better. */
const LOOKS_SECONDS = 1;
/** How often those who are where they should be find out whether that is still so. */
const RESTS_SECONDS = 0.15;
/** Less than this in one frame is as good as nothing, in metres. */
const STIRS_M = 0.0005;

export interface Place {
  x: number;
  z: number;
  /** What they stand on, in metres. */
  y: number;
  /** The floor of the trench there. */
  floor: number;
  /** From 0 on the floor to 1 on the ledge, by height and by the time it takes. */
  up: number;
  climbed: number;
  /** The way to the wall that they stand at, in radians, or else to the nearest. */
  wall: number;
  /** Whether they are between ledges, and not on open ground. */
  between: boolean;
}

/** Finds where someone is drawn, if that is not where the simulation has them. */
export type WhereDrawn = (entity: number) => { x: number; y: number; z: number } | undefined;

/** What someone wants. */
export interface Wish {
  /** Where the simulation has them, and the height of the ground there. */
  x: number;
  z: number;
  ground: number;
  /** Which way they look. */
  heading: number;
  inTrench: boolean;
  /** Not for those who work on the floor, or creatures. */
  climbs: boolean;
}

interface Stay extends Place {
  id: number;
  /** Where the simulation had them last. */
  fromX: number;
  fromZ: number;
  moved: number;
  speed: number;
  moving: boolean;
  /** Seconds since they set off or stopped. */
  since: number;
  /** From the wall that they have chosen into the trench. */
  outX: number;
  outZ: number;
  chosen: boolean;
  /** They get down to go to another one. */
  leaves: boolean;
  /** Along the wall, to make room for others. */
  slide: number;
  /** Where on the ledge they would stand. */
  spotX: number;
  spotZ: number;
  shiftX: number;
  shiftZ: number;
  looks: number;
  seen: number;
  /** Has arrived on the ledge as it was then, and does nothing for so many seconds. */
  arrived: number;
  rests: number;
}

const length = (x: number, z: number): number => Math.sqrt(x * x + z * z);
const clamp = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (from: number, to: number, x: number): number => {
  const t = clamp((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};

/** Two steps up, and not a ramp. */
export const rise = (climbed: number): number =>
  0.5 * smooth(0.1, 0.45, climbed) + 0.5 * smooth(0.55, 0.9, climbed);

const cellOf = (x: number, z: number): number => Math.floor(z) * 4096 + Math.floor(x);

export class TrenchPlaces {
  readonly #ledges: Ledges;
  readonly #stays = new Map<number, Stay>();
  /** Those who have a place on a ledge, by the cell that it is in. */
  readonly #taken = new Map<number, Stay[]>();
  readonly #neighbours: Stay[] = [];
  #frame = 0;

  constructor(ledges: Ledges) {
    this.#ledges = ledges;
  }

  clear(): void {
    this.#stays.clear();
    this.#taken.clear();
  }

  /** Begins a frame, in which everyone is asked for once. */
  start(): void {
    this.#frame++;
    this.#taken.clear();
    for (const [id, stay] of this.#stays) {
      if (stay.seen < this.#frame - 1) this.#stays.delete(id);
      else if (stay.chosen) this.#take(stay);
    }
  }

  /** Where someone was drawn last. */
  of(id: number): Readonly<Place> | undefined {
    return this.#stays.get(id);
  }

  advance(id: number, wish: Wish, seconds: number): Readonly<Place> {
    const stay = this.#stayOf(id, wish);
    [stay.seen, stay.floor] = [this.#frame, wish.ground];
    this.#watch(stay, wish, seconds);
    if (this.#rests(stay, wish, seconds)) return stay;
    const feet = wish.inTrench ? this.#ledges.near(wish.x, wish.z) : [];
    stay.between = feet.length > 0;
    if (!stay.between) {
      // Out of the trench, or it was shot to pieces around them.
      [stay.climbed, stay.up, stay.slide] = [0, 0, 0];
      [stay.chosen, stay.leaves] = [false, false];
      this.#put(stay, wish, wish.x, wish.z, seconds);
      stay.y = wish.ground;
      return stay;
    }

    this.#choose(stay, wish, feet, seconds);
    const wants = stay.chosen && !stay.leaves;
    stay.climbed = clamp(stay.climbed + seconds / (wants ? UP_SECONDS : -DOWN_SECONDS));
    if (!wants && stay.climbed === 0) [stay.chosen, stay.leaves, stay.slide] = [false, false, 0];
    stay.up = rise(stay.climbed);

    if (!stay.chosen) stay.wall = wallAt(nearest(feet));
    if (stay.climbed < 1) squeeze(wish.x, wish.z, feet, wish.climbs ? WALKS_M : CRAWLS_M);
    let y = wish.ground;
    const { spotX, spotZ } = stay;
    if (stay.chosen) {
      const floor = this.#stand(stay, wish, feet, seconds);
      const share = smooth(0.15, 0.85, stay.climbed);
      point.x += (stay.spotX - point.x) * share;
      point.z += (stay.spotZ - point.z) * share;
      y += ((floor ?? y) + LEDGE_M - y) * stay.up;
    }
    const there = this.#put(stay, wish, point.x, point.z, seconds);
    stay.y = y;
    const still = length(stay.spotX - spotX, stay.spotZ - spotZ) < STIRS_M;
    const settled = there && still && wants && stay.climbed === 1;
    stay.arrived = settled ? this.#ledges.version : -1;
    return stay;
  }

  #stayOf(id: number, { x, z, ground }: Wish): Stay {
    let stay = this.#stays.get(id);
    if (!stay) {
      stay = {
        id,
        x,
        y: ground,
        z,
        floor: ground,
        up: 0,
        wall: 0,
        between: false,
        fromX: x,
        fromZ: z,
        moved: 0,
        speed: 0,
        moving: false,
        // Whoever has just appeared is where they belong.
        since: Number.POSITIVE_INFINITY,
        outX: 0,
        outZ: 0,
        chosen: false,
        leaves: false,
        climbed: 0,
        slide: 0,
        spotX: x,
        spotZ: z,
        shiftX: 0,
        shiftZ: 0,
        looks: ((id * 37) % 100) / 100,
        seen: 0,
        arrived: -1,
        rests: 0,
      };
      this.#stays.set(id, stay);
    }
    return stay;
  }

  /** Whether nothing can have changed for someone. Most of those in trenches stand still. */
  #rests(stay: Stay, { climbs }: Wish, seconds: number): boolean {
    const same = stay.arrived === this.#ledges.version && stay.moved < STIRS_M;
    if (!same || !climbs || stay.moving) return false;
    stay.rests -= seconds;
    stay.looks -= seconds;
    if (stay.rests > 0) return true;
    stay.rests = RESTS_SECONDS;
    return false;
  }

  /** Finds out whether they stay or are on their way. */
  #watch(stay: Stay, { x, z }: Wish, seconds: number): void {
    const moved = length(x - stay.fromX, z - stay.fromZ);
    stay.moved = moved;
    [stay.fromX, stay.fromZ] = [x, z];
    if (seconds <= 0) return;
    const speed = moved / seconds;
    stay.speed += ((speed < MOST_SPEED ? speed : 0) - stay.speed) * Math.min(1, seconds * 14);
    const moving = stay.speed > (stay.moving ? STOPS : SETS_OFF);
    stay.since = moving === stay.moving ? stay.since + seconds : 0;
    stay.moving = moving;
  }

  #choose(stay: Stay, wish: Wish, feet: readonly Foot[], seconds: number): void {
    if (stay.chosen) {
      if (!wish.climbs || (stay.moving && stay.since > LEAVES_SECONDS)) stay.leaves = true;
      else if (!stay.moving) {
        stay.looks -= seconds;
        if (stay.looks < 0) {
          stay.looks = LOOKS_SECONDS;
          stay.leaves = this.#isBetterElsewhere(stay, wish, feet);
        }
      }
      return;
    }
    if (!wish.climbs || stay.moving || stay.since < SETTLES_SECONDS) return;
    const best = this.#best(stay, wish, feet);
    if (!best) return;
    [stay.outX, stay.outZ] = [best.outX, best.outZ];
    [stay.spotX, stay.spotZ] = [best.x + best.outX * STANDS_M, best.z + best.outZ * STANDS_M];
    stay.chosen = true;
    this.#take(stay);
  }

  #isBetterElsewhere(stay: Stay, wish: Wish, feet: readonly Foot[]): boolean {
    const best = this.#best(stay, wish, feet);
    if (!best || best.outX * stay.outX + best.outZ * stay.outZ > 0.3) return false;
    const own = this.#own(stay, feet);
    return !own || this.#cost(stay, wish, best) + 0.8 < this.#cost(stay, wish, own);
  }

  #best(stay: Stay, wish: Wish, feet: readonly Foot[]): Foot | undefined {
    let [best, least]: [Foot | undefined, number] = [undefined, Number.POSITIVE_INFINITY];
    for (const foot of feet) {
      const cost = this.#cost(stay, wish, foot);
      if (cost < least) [best, least] = [foot, cost];
    }
    return best;
  }

  /** The nearer, the more in front of them and the less crowded the better. */
  #cost(stay: Stay, { heading }: Wish, { x, z, outX, outZ, away }: Foot): number {
    const behind = 1 + outX * Math.sin(heading) - outZ * Math.cos(heading);
    const [spotX, spotZ] = [x + outX * STANDS_M, z + outZ * STANDS_M];
    let crowd = 0;
    for (const other of this.#around(spotX, spotZ)) {
      if (other === stay || other.outX * outX + other.outZ * outZ < 0.5) continue;
      if (length(other.spotX - spotX, other.spotZ - spotZ) < 0.5) crowd = 1.5;
    }
    return away + 3 * Math.max(0, away - 1.4) + 1.2 * behind + crowd;
  }

  /** The place at the wall that they have chosen, which may turn a corner by and by. */
  #own({ outX, outZ, slide }: Stay, feet: readonly Foot[]): Foot | undefined {
    let [own, least]: [Foot | undefined, number] = [undefined, Number.POSITIVE_INFINITY];
    for (const foot of feet) {
      const turned = foot.outX * outX + foot.outZ * outZ;
      const cost = foot.away + 2 * Math.abs(slide) * (1 - turned);
      if (turned > 0.5 && cost < least) [own, least] = [foot, cost];
    }
    return own;
  }

  /**
   * Finds the place on the ledge, and makes room for others there. Returns the
   * height of the floor below it, unless a shell has just taken it away.
   */
  #stand(stay: Stay, wish: Wish, feet: readonly Foot[], seconds: number): number | undefined {
    const { outX, outZ } = stay;
    let push = 0;
    for (const other of this.#around(stay.spotX, stay.spotZ)) {
      if (other === stay || other.outX * outX + other.outZ * outZ < 0.5) continue;
      const [dx, dz] = [other.spotX - stay.spotX, other.spotZ - stay.spotZ];
      const apart = length(dx, dz);
      if (apart > APART_M) continue;
      // Those on the very same spot go by their numbers.
      const ahead = apart < 0.01 ? other.id - stay.id : dx * outZ - dz * outX;
      push -= (Math.sign(ahead) * (APART_M - apart)) / 2;
    }
    const slide = stay.slide + push * Math.min(1, 9 * seconds);
    stay.slide = Math.min(
      MOST_SLIDE_M,
      Math.max(-MOST_SLIDE_M, slide * (1 - Math.min(1, seconds * 0.5))),
    );
    const [x, z] = [wish.x + outZ * stay.slide, wish.z - outX * stay.slide];
    const own = this.#own(stay, stay.slide === 0 ? feet : this.#ledges.near(x, z));
    if (!own) return undefined;
    // Asking for others below overwrites it.
    const [floor, wayX, wayZ] = [own.y, own.outX, own.outZ];
    let [spotX, spotZ] = [own.x + wayX * STANDS_M, own.z + wayZ * STANDS_M];
    for (const side of this.#ledges.near(spotX, spotZ)) {
      if (side.outX * wayX + side.outZ * wayZ > 0.7) continue;
      const room = CORNER_M - side.away;
      if (room > 0) [spotX, spotZ] = [spotX + side.outX * room, spotZ + side.outZ * room];
    }
    [stay.outX, stay.outZ, stay.spotX, stay.spotZ] = [wayX, wayZ, spotX, spotZ];
    stay.wall = wallAt(stay);
    return floor;
  }

  /**
   * Moves them there from where the simulation has them, but not in a jump.
   * Returns whether they have arrived.
   */
  #put(stay: Stay, wish: Wish, x: number, z: number, seconds: number): boolean {
    const [dx, dz] = [x - wish.x - stay.shiftX, z - wish.z - stay.shiftZ];
    const most = SHIFT_RATE * seconds;
    const share = Math.min(1, most / Math.max(1e-6, length(dx, dz)));
    stay.shiftX += dx * share;
    stay.shiftZ += dz * share;
    [stay.x, stay.z] = [wish.x + stay.shiftX, wish.z + stay.shiftZ];
    return share === 1;
  }

  #take(stay: Stay): void {
    const cell = cellOf(stay.spotX, stay.spotZ);
    const here = this.#taken.get(cell);
    if (here) here.push(stay);
    else this.#taken.set(cell, [stay]);
  }

  /** Everyone with a place on a ledge near a point. */
  #around(x: number, z: number): readonly Stay[] {
    const all = this.#neighbours;
    all.length = 0;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const here = this.#taken.get(cellOf(x + dx, z + dz));
        if (here) for (const stay of here) all.push(stay);
      }
    }
    return all;
  }
}

const point = { x: 0, z: 0 };

const wallAt = ({ outX, outZ }: { outX: number; outZ: number }): number => Math.atan2(-outX, outZ);

const nearest = (feet: readonly Foot[]): Foot =>
  feet.reduce((best, foot) => (foot.away < best.away ? foot : best));

/** Finds the nearest place that is this far from the walls, or in the middle. Into `point`. */
function squeeze(x: number, z: number, feet: readonly Foot[], room: number): void {
  [point.x, point.z] = [x, z];
  for (let round = 0; round < 8; round++) {
    let [pushX, pushZ, all] = [0, 0, 0];
    for (const foot of feet) {
      const [dx, dz] = [point.x - foot.x, point.z - foot.z];
      const out = dx * foot.outX + dz * foot.outZ;
      const beside = Math.abs(dx * foot.outZ - dz * foot.outX);
      const lacks = room - out;
      if (lacks <= 0 || beside > 0.5) continue;
      pushX += foot.outX * lacks * lacks;
      pushZ += foot.outZ * lacks * lacks;
      all += lacks;
    }
    if (all === 0) return;
    point.x += (0.7 * pushX) / all;
    point.z += (0.7 * pushZ) / all;
  }
}
