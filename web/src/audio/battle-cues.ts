/** Turns what happens in the battle into sounds at places on the map. */

import { IMPACT_SECONDS } from "../render/breaker/blow.ts";
import { ROUND_SECONDS } from "../render/delver/dig.ts";
import { speedOf } from "../render/flights.ts";
import type { Heave } from "../render/openings.ts";
import { RELEASE_SECONDS } from "../render/slinger/throw.ts";
import { releaseOf } from "../render/thrown.ts";
import type { Frame } from "../sim/interpolator.ts";
import type { UnitKind, WeaponKind } from "../sim/module.ts";
import {
  type BattleEvent,
  isFired,
  isInside,
  isWorking,
  Order,
  orderIn,
  ownKindIn,
  Role,
  roleIn,
  Thrown,
} from "../sim/snapshot.ts";
import type { Structure } from "../sim/structures.ts";
import { Surface } from "../terrain/surface.ts";
import type { LoopName, SoundName } from "./catalogue.ts";

type Say = (sound: SoundName, x: number, z: number, delay: number, level: number) => void;
type Move = (loop: LoopName, x: number, z: number, speed: number) => void;
/** What the ground is at a place, as far as the player knows. */
type Ground = (x: number, z: number) => number | undefined;
type Site = Pick<Structure, "x" | "z" | "finished" | "health">;

export interface Kinds {
  unit_kinds: readonly Pick<UnitKind, "name" | "steers" | "movement" | "digs_tunnels">[];
  weapons: readonly Pick<WeaponKind, "name" | "blast_cm" | "melee" | "spends_itself">[];
}

const GUNS: Record<string, SoundName> = {
  rifle: "rifle",
  machine_gun: "machine-gun",
  autocannon: "autocannon",
  tank_gun: "tank-gun",
  launcher: "launcher",
  spikes: "stake",
  hive_spikes: "stake",
  bolt_gun: "machine-gun",
  twin_gun: "autocannon",
  short_gun: "launcher",
  drone_gun: "machine-gun",
  flak_guns: "machine-gun",
  rockets: "launcher",
  quills: "stake",
  scrap_cannon: "tank-gun",
  deck_gun: "machine-gun",
  sentry_fire: "machine-gun",
  tower_rivets: "machine-gun",
  post_guns: "autocannon",
  house_rivets: "autocannon",
  pit_gun: "tank-gun",
  drill_rod: "tank-gun",
};
/** Thrown and not fired: it is heard as it leaves, and again where it comes down. */
const LANCE = "bone_lance";
/** Of those who strike, whoever does not cut. */
const HEAVY: Record<string, SoundName> = {
  hammers: "bunker-blast",
  pile_driver: "bunker-blast",
  bucket_wheel: "bunker-blast",
};
/** Machines do not scream. Those that cut are heard at once. */
const TOOLS: Record<string, readonly SoundName[]> = {
  drill: ["saw"],
  cutter: ["wire-crush", "saw"],
  pile_driver: [],
  bucket_wheel: ["wire-crush", "saw"],
};
/** The way of moving of creatures. */
const CRAWLS = "scuttle";
/** That of aircraft. Machines have an engine up there, and all others call. */
const FLIES = "fly";
const ROTORS: Record<string, LoopName> = { gunship: "engine-light", lifter: "engine-heavy" };
/** That of machines on legs. Two of their feet come down in this time, at any speed. */
const [STEPS, TREAD_SECONDS] = ["legs", 0.45];
/** Events of one tick are spread over it. */
const TICK_SECONDS = 0.05;
/** How long before it lands a shell is heard. */
const WHISTLE_SECONDS = 0.9;
/** One stroke of a spade, as the soldiers dig on the screen. */
const STROKE_SECONDS = 1.7;
/** What someone who puts up or repairs a building does, stroke by stroke. */
const BUILDING: readonly SoundName[] = [
  "hammer",
  "hammer",
  "saw",
  "timber",
  "hammer",
  "hammer",
  "hammer",
  "timber",
];
/** Both shovels of a creature come down once in each round. */
const SCOOP_SECONDS = ROUND_SECONDS / 2;
/** How often each creature on the run calls. */
const CALL_SECONDS = 8;
/** How often someone who climbs through wire makes it rattle. */
const RATTLE_SECONDS = 0.9;
const CLIMBS_SPEED = 0.2;
/** Work this close to an unfinished bunker is work on it. */
const SITE_M = 6;
/** What a vehicle is heard with as it drives onto it. */
const CRUSHED: Readonly<Record<number, SoundName>> = {
  [Surface.FlatWire]: "wire-crush",
  [Surface.BrokenWall0]: "sandbag",
};
/** Faster than anything goes: it was put there. */
const JUMP_SPEED = 40;
const RUNS_SPEED = 1;
/** Everything whole numbers are multiplied by to look random, from 0 to 1. */
const scatter = (id: number): number => (id * 0.618034) % 1;

/** The number of the gun: who carries it, or what it is part of. */
const whose = (event: BattleEvent): number =>
  (event.type === "shot" ? event.structure : undefined) ?? event.entity;

/** Something that is heard later. */
interface Later {
  sound: SoundName;
  x: number;
  z: number;
  left: number;
}
const MOST_LATER = 96;

export class BattleCues {
  /** The kinds that this battle has. */
  info: Kinds | undefined;
  readonly #say: Say;
  readonly #move: Move;
  readonly #ground: Ground;
  /** The first `#waiting` of these are in use. */
  readonly #later: Later[] = Array.from({ length: MOST_LATER }, () => ({
    sound: "impact",
    x: 0,
    z: 0,
    left: 0,
  }));
  #waiting = 0;
  #time = 0;
  /** Who was where in the last frame, by ascending id. */
  #known = 0;
  #ids = new Int32Array(512);
  #x = new Float32Array(512);
  #z = new Float32Array(512);

  constructor(say: Say, move: Move, ground: Ground) {
    this.#say = say;
    this.#move = move;
    this.#ground = ground;
  }

  /** For a new battle. */
  clear(): void {
    this.#waiting = this.#known = this.#time = 0;
  }

  /** What has just happened. */
  take(events: readonly BattleEvent[]): void {
    for (const event of events) {
      const { x, z, entity, type } = event;
      // Always the same for one gun, so that a burst keeps its rhythm.
      const delay = scatter(whose(event)) * TICK_SECONDS;
      const weapon = this.info?.weapons[event.weapon];
      if (type === "shot" && weapon?.melee) {
        const heavy = HEAVY[weapon.name];
        const tool = TOOLS[weapon.name];
        // When one sees it land, and where.
        if (heavy) this.#wait(heavy, event.toX, event.toZ, IMPACT_SECONDS);
        for (const sound of tool ?? (heavy ? ["shriek"] : ["slash", "shriek"]))
          this.#say(sound, x, z, delay, 1);
      } else if (type === "shot" && weapon?.name === LANCE) {
        this.#say("shriek", x, z, delay, 1);
        this.#wait("throw", x, z, RELEASE_SECONDS);
        const flight = Math.hypot(event.toX - x, event.toZ - z) / speedOf(LANCE);
        this.#wait("stake", event.toX, event.toZ, RELEASE_SECONDS + flight);
      } else if (type === "shot") {
        this.#say(GUNS[weapon?.name ?? ""] ?? "rifle", x, z, delay, 1);
        const flight = Math.hypot(event.toX - x, event.toZ - z) / speedOf(weapon?.name);
        // What goes past an aircraft hits nothing.
        if (!event.hit && !event.high && !weapon?.blast_cm) {
          this.#wait("impact", event.toX, event.toZ, delay + flight);
        }
      } else if (type === "launch") {
        if (entity >= 0) this.#say("mortar", x, z, delay, 1);
        this.#wait("incoming", event.toX, event.toZ, event.seconds - WHISTLE_SECONDS);
      } else if (type === "blast") {
        if (weapon?.spends_itself) this.#say("shriek", x, z, 0, 1);
        // The blow has been heard already.
        else if (weapon?.melee) continue;
        const size = (weapon?.blast_cm || 500) / 500;
        if (weapon?.name === "mine") this.#say("mine-blast", x, z, 0, 1);
        else this.#say("explosion", x, z, 0, Math.min(1, 0.3 + 0.7 * size));
      } else if (type === "throw") {
        if (isFired(event)) {
          this.#say("mortar", x, z, delay, 1);
          this.#wait("incoming", event.toX, event.toZ, event.seconds - WHISTLE_SECONDS);
        } else if (entity >= 0) this.#wait("throw", x, z, releaseOf(event));
        const lands = event.what === Thrown.Smoke ? "impact" : "grenade-roll";
        this.#wait(lands, event.toX, event.toZ, event.seconds);
      } else if (type === "burst") {
        this.#say("bunker-blast", x, z, 0, 1);
      } else if (type === "collapse") {
        this.#say("collapse", x, z, 0, 1);
      } else if (type === "death") {
        this.#say(this.#lastSound(event.kind), x, z, delay, 1);
      }
    }
  }

  /** Where somebody comes up through the ground. It has no recording of its own. */
  heave(heaves: readonly Heave[]): void {
    for (const { x, z, shakes, bursts } of heaves) {
      if (bursts) this.#say("collapse", x, z, 0, 1);
      if (shakes <= 0) continue;
      this.#say("explosion-far", x, z, 0, 0.6 * shakes);
      this.#say("dig", x, z, 0.25, shakes);
    }
  }

  /** `elapsed` is time of the battle, so all this stands still while it is paused. */
  frame(frame: Frame, elapsed: number, sites: readonly Site[]): void {
    if (elapsed <= 0) return;
    const before = this.#time;
    this.#time += elapsed;
    this.#sayWaiting(elapsed);
    let known = 0;
    for (let i = 0; i < frame.count; i++) {
      const id = frame.ids[i] ?? 0;
      const [x, z] = [frame.x[i] ?? 0, frame.z[i] ?? 0];
      while (known < this.#known && (this.#ids[known] ?? 0) < id) known++;
      const seen = known < this.#known && this.#ids[known] === id;
      const gone = seen ? Math.hypot(x - (this.#x[known] ?? 0), z - (this.#z[known] ?? 0)) : 0;
      const speed = gone / elapsed < JUMP_SPEED ? gone / elapsed : 0;
      const packed = frame.packed[i] ?? 0;
      const kind = this.info?.unit_kinds[ownKindIn(packed)];
      if (!kind) continue;
      const below = this.#ground(x, z);
      const last = seen ? this.#ground(this.#x[known] ?? 0, this.#z[known] ?? 0) : below;
      if (below === Surface.Wire2 && !kind.steers && speed > CLIMBS_SPEED) {
        const rattles = last !== below || this.#beat(id, RATTLE_SECONDS, before) >= 0;
        if (rattles) this.#say("wire-rattle", x, z, 0, 1);
      }
      if (kind.movement === STEPS) {
        this.#move("engine-light", x, z, speed);
        const treads = speed > CLIMBS_SPEED && this.#beat(id, TREAD_SECONDS, before) >= 0;
        if (treads) this.#say("sandbag", x, z, 0, 0.7);
      } else if (kind.steers) {
        const crushed = last !== below && below !== undefined ? CRUSHED[below] : undefined;
        if (crushed) this.#say(crushed, x, z, 0, 1);
        this.#move(kind.movement === "wheels" ? "engine-light" : "engine-heavy", x, z, speed);
      } else if (kind.movement === FLIES) {
        const engine = ROTORS[kind.name];
        // It never stands still up there.
        if (engine) this.#move(engine, x, z, Math.max(speed, RUNS_SPEED));
        else if (this.#beat(id, CALL_SECONDS, before) >= 0) this.#say("shriek", x, z, 0, 0.5);
      } else if (kind.movement === CRAWLS) {
        // In a tunnel nobody is heard.
        if (isInside(packed)) continue;
        const digs = kind.digs_tunnels && isWorking(packed);
        if (digs && this.#beat(id, SCOOP_SECONDS, before) >= 0) this.#say("dig", x, z, 0, 1);
        if (speed < RUNS_SPEED) continue;
        this.#move("scuttle", x, z, speed);
        if (this.#beat(id, CALL_SECONDS, before) >= 0) this.#say("shriek", x, z, 0, 0.6);
      } else if (roleIn(packed) === Role.Inside) {
        if (speed > RUNS_SPEED) this.#say("boots-planks", x, z, 0, 1);
      } else if (isWorking(packed)) {
        const beat = this.#beat(id, STROKE_SECONDS, before);
        if (beat < 0) continue;
        this.#say(this.#stroke(packed, beat + id, isSite(sites, x, z)), x, z, 0, 1);
      }
    }
    this.#remember(frame);
  }

  /** What someone at work is heard with. Only of their own side is it known what they lay. */
  #stroke(packed: number, count: number, builds: boolean): SoundName {
    const order = orderIn(packed);
    if (order === Order.LayWall) return "sandbag";
    if (order === Order.LayWire) return count % 4 === 0 ? "wire-unroll" : "stake";
    if (order === Order.LayMines) return count % 3 === 0 ? "mine-arm" : "dig";
    // Nobody saws at a vehicle.
    if (order === Order.Mend) return "hammer";
    if (!builds) return "dig";
    return BUILDING[count % BUILDING.length] ?? "hammer";
  }

  /** The number of the beat that has just begun for someone, or -1. */
  #beat(id: number, period: number, before: number): number {
    const shift = scatter(id);
    const beat = Math.floor(this.#time / period + shift);
    return beat === Math.floor(before / period + shift) ? -1 : beat;
  }

  #lastSound(kind: number): SoundName {
    const { name = "", steers = false, movement } = this.info?.unit_kinds[kind] ?? {};
    if (steers || ROTORS[name]) return "wreck";
    return movement === CRAWLS || movement === FLIES ? "creature-death" : "fall";
  }

  /** If too much is on its way already, this is not missed. */
  #wait(sound: SoundName, x: number, z: number, seconds: number): void {
    const later = this.#later[this.#waiting];
    if (!later) return;
    this.#waiting++;
    [later.sound, later.x, later.z, later.left] = [sound, x, z, seconds];
  }

  #sayWaiting(elapsed: number): void {
    for (let i = this.#waiting - 1; i >= 0; i--) {
      const later = this.#later[i];
      if (!later) continue;
      later.left -= elapsed;
      if (later.left > 0) continue;
      this.#say(later.sound, later.x, later.z, 0, 1);
      const last = this.#later[--this.#waiting];
      if (last) [this.#later[i], this.#later[this.#waiting]] = [last, later];
    }
  }

  #remember({ count, ids, x, z }: Frame): void {
    if (this.#ids.length < ids.length) {
      this.#ids = new Int32Array(ids.length);
      [this.#x, this.#z] = [new Float32Array(ids.length), new Float32Array(ids.length)];
    }
    this.#ids.set(ids);
    this.#x.set(x);
    this.#z.set(z);
    this.#known = count;
  }
}

function isSite(sites: readonly Site[], x: number, z: number): boolean {
  for (const site of sites) {
    if (site.finished && site.health >= 100) continue;
    if (Math.hypot(site.x - x, site.z - z) < SITE_M) return true;
  }
  return false;
}
