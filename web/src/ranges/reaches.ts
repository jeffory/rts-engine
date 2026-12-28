/**
 * What weapons can reach: parts of discs on the ground, one for everyone who
 * carries one. Knows nothing about drawing.
 */

import type { Ground } from "../input/facing.ts";
import type { Frame } from "../sim/interpolator.ts";
import type { StructureKind, WeaponKind } from "../sim/module.ts";
import { isInside, weaponIn } from "../sim/snapshot.ts";
import type { Place } from "../sim/tactics.ts";

/**
 * For each reach: x, z, how far it goes and how much of its middle is too
 * close, all in metres. Then the way its middle points, as x and z, half the
 * angle that it covers, and the number of the weapon.
 */
export const NUMBERS = 8;

export class Reaches {
  count = 0;
  numbers = new Float32Array(NUMBERS * 512);
  /** How many carry each weapon. */
  readonly carriers = new Map<number, number>();

  clear(): void {
    this.count = 0;
    this.carriers.clear();
  }

  /** Counts somebody, who may have more than one reach. */
  carry(weapon: number): void {
    this.carriers.set(weapon, (this.carriers.get(weapon) ?? 0) + 1);
  }

  /** `way` is in radians, clockwise from north, and `arc` in degrees. */
  add(
    { range_cm, min_range_cm, arc_deg }: WeaponKind,
    weapon: number,
    x: number,
    z: number,
    way: number,
    arc = arc_deg,
  ): void {
    const at = NUMBERS * this.count++;
    if (at === this.numbers.length) {
      const larger = new Float32Array(2 * at);
      larger.set(this.numbers);
      this.numbers = larger;
    }
    const half = (Math.min(arc, 360) * Math.PI) / 360;
    this.numbers[at] = x;
    this.numbers[at + 1] = z;
    this.numbers[at + 2] = range_cm / 100;
    this.numbers[at + 3] = min_range_cm / 100;
    this.numbers[at + 4] = Math.sin(way);
    this.numbers[at + 5] = -Math.cos(way);
    this.numbers[at + 6] = half;
    this.numbers[at + 7] = weapon;
  }

  /** How far a point is outside everything they reach, negative inside. */
  outside(x: number, z: number): number {
    let nearest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < this.count; i++) nearest = Math.min(nearest, this.outsideOf(i, x, z));
    return nearest;
  }

  /** The same for one of them. `render/range-field.ts` has it for the graphics card. */
  outsideOf(i: number, x: number, z: number): number {
    const [atX = 0, atZ = 0, range = 0, least = 0, wayX = 0, wayZ = 0, half = 0] =
      this.numbers.subarray(NUMBERS * i, NUMBERS * (i + 1));
    const [dx, dz] = [x - atX, z - atZ];
    const away = Math.hypot(dx, dz);
    const off = Math.max(away - range, least > 0 ? least - away : -range);
    if (half >= Math.PI) return off;
    const [ahead, beside] = [dx * wayX + dz * wayZ, Math.abs(dz * wayX - dx * wayZ)];
    // From the nearest point of the edge of the arc.
    const [sin, cos] = [Math.sin(half), Math.cos(half)];
    const along = Math.min(range, Math.max(0, beside * sin + ahead * cos));
    const aside = Math.hypot(beside - sin * along, ahead - cos * along);
    return Math.max(off, beside * cos - ahead * sin > 0 ? aside : -aside);
  }
}

/** Something that people shoot from the inside of. */
export interface Site {
  x: number;
  z: number;
  heading: number;
  kind: StructureKind;
}

/** Someone in a structure, and the number of the port where they stand. */
export interface Member {
  weapon: number;
  port: number;
}

/** Weapons as they count here. Those that do not are left out, but keep their numbers. */
export type Guns = readonly (WeaponKind | undefined)[];

/** Those that can be fired at a place. They are turned to wherever that is. */
export const forPlaces = (weapons: readonly WeaponKind[]): Guns =>
  weapons.map((kind) => (kind.at_places ? { ...kind, arc_deg: 360 } : undefined));

/** Where each port is, and which way it faces. */
function portsOf({ x, z, heading, kind }: Site): { x: number; z: number; way: number }[] {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  return kind.ports.map(([right, front, facesRight, facesFront]) => ({
    x: x + (cos * right + sin * front) / 100,
    z: z + (sin * right - cos * front) / 100,
    way: heading + Math.atan2(facesRight, facesFront),
  }));
}

/**
 * Whoever has nobody to shoot at goes to a free port where there is, so a weapon
 * reaches as far from all of those as from the one where its carrier stands.
 */
export function addGarrison(
  out: Reaches,
  weapons: Guns,
  site: Site,
  members: readonly Member[],
): void {
  const everything = new Set(members.map(({ weapon }) => weapon));
  for (const { weapon } of members) if (canShoot(weapons[weapon])) out.carry(weapon);
  portsOf(site).forEach(({ x, z, way }, port) => {
    const here = members.filter((member) => member.port === port).map(({ weapon }) => weapon);
    for (const weapon of here.length > 0 ? here : everything) {
      const kind = weapons[weapon];
      if (canShoot(kind)) out.add(kind, weapon, x, z, way, site.kind.port_arc_deg);
    }
  });
}

/** What a building shoots with by itself, in every direction. */
export function addGun(out: Reaches, weapons: Guns, { x, z, kind }: Site): void {
  const weapon = kind.gun?.weapon ?? -1;
  const gun = weapons[weapon];
  if (!canShoot(gun)) return;
  out.carry(weapon);
  out.add(gun, weapon, x, z, 0, 360);
}

const canShoot = (kind: WeaponKind | undefined): kind is WeaponKind => kind?.melee === false;

/** What some units reach from where they are. `host` is what a unit is inside. */
export function addUnits(
  out: Reaches,
  frame: Frame,
  meant: (unit: number) => boolean,
  weapons: Guns,
  host: (unit: number) => Site | undefined,
): void {
  const garrisons = new Map<number, number[]>();
  for (let i = 0; i < frame.count; i++) {
    const unit = frame.unitIds[i] ?? -1;
    if (!meant(unit)) continue;
    if (isInside(frame.packed[i] ?? 0)) {
      const members = garrisons.get(unit);
      if (members) members.push(i);
      else garrisons.set(unit, [i]);
      continue;
    }
    const weapon = weaponIn(frame.state[i] ?? 0);
    const kind = weapons[weapon];
    if (!canShoot(kind)) continue;
    out.carry(weapon);
    out.add(kind, weapon, frame.x[i] ?? 0, frame.z[i] ?? 0, frame.aim[i] ?? 0);
  }
  for (const [unit, members] of garrisons) {
    const site = host(unit);
    if (!site) continue;
    const ports = portsOf(site);
    const inside = members.map((i) => {
      const away = ports.map(({ x, z }) =>
        Math.hypot(x - (frame.x[i] ?? 0), z - (frame.z[i] ?? 0)),
      );
      return { weapon: weaponIn(frame.state[i] ?? 0), port: away.indexOf(Math.min(...away)) };
    });
    addGarrison(out, weapons, site, inside);
  }
}

/** What units would reach in every direction from somewhere else. */
export function addUnitsAt(
  out: Reaches,
  frame: Frame,
  weapons: Guns,
  places: ReadonlyMap<number, Ground>,
): void {
  for (let i = 0; i < frame.count; i++) {
    const at = places.get(frame.unitIds[i] ?? -1);
    const weapon = weaponIn(frame.state[i] ?? 0);
    const kind = weapons[weapon];
    if (!at || !canShoot(kind)) continue;
    out.carry(weapon);
    out.add(kind, weapon, at.x, at.z, 0);
  }
}

/** Those who go to a structure take the ports in their order. */
export function membersOf(frame: Frame, unit: number): Member[] {
  const members: Member[] = [];
  for (let i = 0; i < frame.count; i++) {
    if (frame.unitIds[i] !== unit) continue;
    members.push({ weapon: weaponIn(frame.state[i] ?? 0), port: members.length });
  }
  return members;
}

/**
 * What units would reach from their places after an order. The mouse may have
 * moved on `by` some way since the simulation was asked for them, and `turn` is
 * how far the direction that it draws has turned meanwhile, in radians.
 */
export function addPlaces(
  out: Reaches,
  frame: Frame,
  weapons: readonly WeaponKind[],
  places: readonly Pick<Place, "x" | "z" | "who" | "gun">[],
  { by, turn }: { by: Ground; turn: number },
): void {
  const placeOf = new Map(places.map((place) => [place.who, place]));
  for (let i = 0; i < frame.count; i++) {
    const place = placeOf.get(frame.ids[i] ?? -1);
    const weapon = weaponIn(frame.state[i] ?? 0);
    const kind = weapons[weapon];
    if (!place || !canShoot(kind)) continue;
    out.carry(weapon);
    out.add(kind, weapon, place.x + by.x, place.z + by.z, (place.gun ?? 0) + turn);
  }
}

export interface Verdict {
  /** From the nearest of them. */
  metres: number;
  words: string;
  /** Whether anybody can shoot that far. */
  reached: boolean;
}

/** What to say about a point. Nothing if there is nobody who could shoot. */
export function judge(
  reaches: Reaches,
  weapons: readonly WeaponKind[],
  x: number,
  z: number,
): Verdict | undefined {
  if (reaches.count === 0) return undefined;
  let [metres, close, aside] = [Number.POSITIVE_INFINITY, false, false];
  const can = new Set<number>();
  for (let i = 0; i < reaches.count; i++) {
    const at = NUMBERS * i;
    const [atX = 0, atZ = 0, range = 0, least = 0] = reaches.numbers.subarray(at, at + 4);
    const away = Math.hypot(x - atX, z - atZ);
    metres = Math.min(metres, away);
    if (reaches.outsideOf(i, x, z) <= 0) can.add(reaches.numbers[at + 7] ?? 0);
    else if (away < least) close = true;
    else if (away <= range) aside = true;
  }
  const why = close ? "too close" : aside ? "outside the arc" : "out of range";
  const all = [...reaches.carriers.keys()];
  const words =
    can.size === 0
      ? why
      : can.size === all.length
        ? "in range"
        : `only ${listed(
            all.filter((weapon) => can.has(weapon)),
            reaches,
            weapons,
          )}`;
  return { metres: Math.round(metres), words, reached: can.size > 0 };
}

/** "rifles and machine gun" */
function listed(some: number[], { carriers }: Reaches, weapons: readonly WeaponKind[]): string {
  if (some.length > 2) return "some of them";
  const name = (weapon: number) => {
    const one = weapons[weapon]?.name.replaceAll("_", " ") ?? "?";
    return (carriers.get(weapon) ?? 0) > 1 ? `${one}s` : one;
  };
  return some.map(name).join(" and ");
}
