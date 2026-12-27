/**
 * Fights inside structures, as the player sees them. The simulation says who is
 * where. While people of the player take part, the roof is away, and those inside
 * are drawn where they really are and not in front of their slits.
 */

import type { Frame } from "../sim/interpolator.ts";
import type { StructureKind } from "../sim/module.ts";
import { type BattleEvent, isInside, ownerIn, Role, roleIn, Thrown } from "../sim/snapshot.ts";
import type { Structure } from "../sim/structures.ts";
import type { AtDoor } from "./figures.ts";
import { type Hole, holesOf } from "./opening-dust.ts";
import { UNDER_THROW_SECONDS } from "./soldier/throw-moves.ts";

/** From where somebody at a port stands to where they are shown, as in the simulation. */
const BACK_M = 1.45;
/** Someone at a port is this far from the walls, but not further. */
const PORT_M = 1.7;
/** The roof stays away for a moment after a fight, or it would flicker. */
const LINGERS_SECONDS = 1.6;
/** Until the first ones are in after a grenade, and a little more. */
const BLOWN_SECONDS = 0.5;
/** Those in front of the wall with the door who are not further from it press against it. */
const AT_WALL_M = 1.25;
/** From the middle of the logs, whose outside the data does not know, to somebody's back. */
const PRESSED_M = 0.8;
/** Those this close to the door lean round its post. Others shoot past them. */
const LEANS_M = 1.5;
/** Where those stand, beside the middle of the door and in front of the wall. */
const [LEAN_ASIDE_M, LEAN_BEFORE_M] = [0.78, 0.72];
/** Whoever throws needs room for the arm between the wall and the post. */
const [THROW_ASIDE_M, THROW_BEFORE_M] = [0.95, 1];
/** This long before a grenade goes off they turn away. */
const BRACES_SECONDS = 1.1;
/** To their place at the wall and away from it, in metres per second. */
const SHIFT_RATE = 1.5;

/** Where somebody is drawn, and what they have to do with a door. */
export interface Indoor {
  x: number;
  /** The floor, if there is one. The ground in there is as high as the roof. */
  y: number | undefined;
  z: number;
  door?: AtDoor | undefined;
}

interface Site {
  structure: Structure;
  kind: StructureKind;
  slits: Hole[];
  door: Hole | undefined;
  /** Seconds since anybody of the player's fought there. */
  quiet: number;
  /** Seconds until a grenade goes off in there, and since the last one did. */
  fuse: number;
  blown: number;
  /** Whether somebody of the player's is inside, and of others. */
  own: boolean;
  others: boolean;
  raided: boolean;
}

/** What it needs from the view of the structures. */
export interface Roofs {
  readonly finished: readonly Structure[];
  openUp(ids: ReadonlySet<number>): void;
}

export class Indoors {
  readonly #roofs: Roofs;
  readonly #kinds: () => readonly StructureKind[];
  readonly #player: number;
  readonly #sites = new Map<number, Site>();
  /** For how much longer somebody is throwing. */
  readonly #throwers = new Map<number, number>();
  /** How far somebody is drawn from where the simulation has them. */
  readonly #shifts = new Map<number, { x: number; z: number; seen: number }>();
  #frame = 0;
  #elapsed = 0;

  constructor(roofs: Roofs, kinds: () => readonly StructureKind[], player: number) {
    [this.#roofs, this.#kinds, this.#player] = [roofs, kinds, player];
  }

  clear(): void {
    this.#sites.clear();
    this.#shifts.clear();
    this.#throwers.clear();
    this.#roofs.openUp(new Set());
  }

  /** Call before anything of a frame is drawn. */
  update(frame: Frame, events: readonly BattleEvent[], elapsed: number): void {
    this.#frame++;
    this.#elapsed = elapsed;
    this.#find();
    if (this.#sites.size === 0) {
      this.#roofs.openUp(new Set());
      return;
    }
    for (const site of this.#sites.values()) {
      site.quiet += elapsed;
      site.fuse -= elapsed;
      site.blown += elapsed;
      site.own = site.others = site.raided = false;
    }
    this.#look(frame);
    for (const [entity, left] of this.#throwers) {
      if (left > elapsed) this.#throwers.set(entity, left - elapsed);
      else this.#throwers.delete(entity);
    }
    for (const event of events) {
      if (event.type === "throw" && event.what === Thrown.Inside) {
        const site = this.#at(event.toX, event.toZ);
        if (site) site.fuse = event.bursts;
        this.#throwers.set(event.entity, UNDER_THROW_SECONDS);
      }
      if (event.type === "burst") {
        const site = this.#sites.get(event.structure);
        if (site) site.blown = 0;
      }
      if (event.type !== "shot") continue;
      const site = this.#at(event.toX, event.toZ) ?? this.#at(event.x, event.z);
      // Somebody shoots in from the door, or out through it.
      if (site) site.quiet = 0;
    }
    const open = new Set<number>();
    for (const [id, site] of this.#sites) {
      if (site.own && site.raided) site.quiet = 0;
      if (site.quiet < LINGERS_SECONDS) open.add(id);
    }
    this.#roofs.openUp(open);
    for (const [id, { seen }] of this.#shifts) {
      if (seen < this.#frame - 1) this.#shifts.delete(id);
    }
  }

  /** The openings of a structure, for the dust. */
  holes(structure: number): Hole[] {
    const site = this.#sites.get(structure);
    if (!site) return [];
    return site.door ? [...site.slits, site.door] : site.slits;
  }

  /** The floor of a structure whose walls are around a point. */
  floorAt(x: number, z: number): number | undefined {
    return this.#at(x, z)?.structure.floor;
  }

  /** Where somebody is drawn, unless it is just where they are. Nothing for `false`. */
  place(frame: Frame, i: number): Indoor | false | undefined {
    const packed = frame.packed[i] ?? 0;
    const [role, inside] = [roleIn(packed), isInside(packed)];
    if (role === Role.None && !inside) return undefined;
    const [x, z] = [frame.x[i] ?? 0, frame.z[i] ?? 0];
    if (role === Role.Inside) {
      const site = this.#at(x, z, PORT_M);
      if (!site || site.quiet >= LINGERS_SECONDS) return false;
      const within = this.#at(x, z) !== undefined;
      return { x, y: within ? site.structure.floor : undefined, z, door: doorOf(site, role, x, z) };
    }
    if (inside) return this.within(x, z) ?? false;
    return this.#outside(frame.ids[i] ?? -1, role, x, z);
  }

  /** Where somebody is inside whom the simulation has at a port, if one looks in there. */
  within(x: number, z: number): Indoor | undefined {
    const site = this.#at(x, z, PORT_M);
    // Those whom a grenade kills begin to fall right before the roof goes away.
    const seen = site && (site.quiet < LINGERS_SECONDS || site.blown < BLOWN_SECONDS);
    if (!seen) return undefined;
    const slit = site.slits.find((hole) => Math.hypot(hole.x - x, hole.z - z) < 0.6);
    const out = slit?.out ?? { x: 0, z: 0 };
    return { x: x - out.x * BACK_M, y: site.structure.floor, z: z - out.z * BACK_M };
  }

  /** Those at the door stand closer to the wall than the simulation has them. */
  #outside(entity: number, role: Role, x: number, z: number): Indoor | undefined {
    const site = this.#nearDoor(x, z);
    if (!site?.door) return undefined;
    const door = doorOf(site, role, x, z);
    if (!door) return undefined;
    const { out } = site.door;
    const want = { x: 0, z: 0 };
    if (door.at !== "away") {
      const [aside, before] = this.#throwers.has(entity)
        ? [THROW_ASIDE_M, THROW_BEFORE_M]
        : door.at === "post"
          ? [LEAN_ASIDE_M, LEAN_BEFORE_M]
          : [Math.abs(door.aside), PRESSED_M];
      const [along, away] = [Math.sign(door.aside) * aside - door.aside, before - door.before];
      want.x = out.x * away - out.z * along;
      want.z = out.z * away + out.x * along;
    }
    const shift = this.#shifts.get(entity) ?? { x: 0, z: 0, seen: 0 };
    this.#shifts.set(entity, shift);
    const [dx, dz] = [want.x - shift.x, want.z - shift.z];
    const share = Math.min(1, (SHIFT_RATE * this.#elapsed) / Math.max(0.001, Math.hypot(dx, dz)));
    [shift.x, shift.z, shift.seen] = [shift.x + dx * share, shift.z + dz * share, this.#frame];
    return { x: x + shift.x, y: undefined, z: z + shift.z, door };
  }

  #find(): void {
    const { finished } = this.#roofs;
    const standing = new Set(finished.map(({ id }) => id));
    for (const id of this.#sites.keys()) if (!standing.has(id)) this.#sites.delete(id);
    const kinds = this.#kinds();
    for (const structure of finished) {
      const known = this.#sites.get(structure.id);
      const kind = kinds[structure.kind];
      if (known) known.structure = structure;
      if (known || !kind || kind.ports.length === 0) continue;
      const holes = holesOf(kind, structure);
      this.#sites.set(structure.id, {
        ...{ structure, kind, quiet: LINGERS_SECONDS, fuse: 0, blown: BLOWN_SECONDS },
        slits: holes.filter(({ door }) => !door),
        door: holes.find(({ door }) => door),
        ...{ own: false, others: false, raided: false },
      });
    }
  }

  #look(frame: Frame): void {
    for (let i = 0; i < frame.count; i++) {
      const packed = frame.packed[i] ?? 0;
      if (!isInside(packed)) continue;
      const site = this.#at(frame.x[i] ?? 0, frame.z[i] ?? 0, PORT_M);
      if (!site) continue;
      if (ownerIn(packed) === this.#player) site.own = true;
      else site.others = true;
      if (roleIn(packed) === Role.Inside) site.raided = true;
    }
  }

  #nearDoor(x: number, z: number): Site | undefined {
    let [best, least]: [Site | undefined, number] = [undefined, 9];
    for (const site of this.#sites.values()) {
      const { door } = site;
      const away = door ? Math.hypot(door.x - x, door.z - z) : Number.POSITIVE_INFINITY;
      if (away < least) [best, least] = [site, away];
    }
    return best;
  }

  /** The structure whose walls are around a point, or almost. */
  #at(x: number, z: number, margin = 0.1): Site | undefined {
    for (const site of this.#sites.values()) {
      const { structure: s, kind } = site;
      const [dx, dz] = [x - s.x, z - s.z];
      const [sin, cos] = [Math.sin(s.heading), Math.cos(s.heading)];
      const [right, front] = [dx * cos + dz * sin, dx * sin - dz * cos];
      const [w, d] = [kind.width_cm / 200 + margin, kind.depth_cm / 200 + margin];
      if (Math.abs(right) < w && Math.abs(front) < d) return site;
    }
    return undefined;
  }
}

/** The outside of the logs is this far in front of the walls in the data. */
const LOGS_M = 0.36;

function doorOf({ door, fuse }: Site, role: Role, x: number, z: number): AtDoor | undefined {
  if (!door) return undefined;
  const { out } = door;
  const [dx, dz] = [x - door.x, z - door.z];
  // To the right for somebody who comes out.
  const aside = -dx * out.z + dz * out.x;
  const before = dx * out.x + dz * out.z + LOGS_M;
  const near = role === Role.Doorway && Math.hypot(aside, before) < LEANS_M;
  return {
    role,
    out: Math.atan2(out.x, -out.z),
    aside,
    before,
    at: near ? "post" : before < AT_WALL_M ? "wall" : "away",
    braces: fuse > 0 && fuse < BRACES_SECONDS,
  };
}
