/** Typed wrapper around the WASM exports. Used by the worker and by Node tools. */

import type { Harm } from "./outlook.ts";
import type { Load } from "./throws.ts";

export type Action =
  | {
      move: {
        units: number[];
        to_cm: [number, number];
        queue?: boolean;
        attack?: boolean;
        /** Once there they line up across the way to this point, and face it. */
        towards_cm?: [number, number];
        /** They go as fast as the slowest of them, and not each as fast as it can. */
        together?: boolean;
      };
    }
  | { attack: { units: number[]; target: number; queue?: boolean } }
  | { stop: { units: number[] } }
  /** They drop everything and run to their edge of the map, or where the player chose. */
  | { fall_back: { units: number[] } }
  /** Chooses that place for all who are told so from now on. Without one it is the edge again. */
  | { fall_back_to: { at_cm?: [number, number] } }
  /** Back and forth between where they are and this point. With `queue` it gets one more. */
  | { patrol: { units: number[]; to_cm: [number, number]; queue?: boolean; together?: boolean } }
  /** Units of the same player. Nobody guards himself. */
  | { guard: { units: number[]; target: number; queue?: boolean } }
  /** Units without a weapon for it, or out of range, ignore this. */
  | { fire_at: { units: number[]; at_cm: [number, number]; queue?: boolean } }
  /** Only the nearest unit does it that can now. The clouds stand across the way to `towards_cm`. */
  | {
      smoke: {
        units: number[];
        at_cm: [number, number];
        towards_cm?: [number, number];
        queue?: boolean;
      };
    }
  /** The same for a grenade. Nobody throws one where it would hurt their own side. */
  | { grenade: { units: number[]; at_cm: [number, number]; queue?: boolean } }
  /** Units that cannot dig ignore these five. */
  | { dig: { units: number[]; line_cm: [number, number][]; queue?: boolean } }
  /** A low wall counts as a trench from then on. */
  | { lay_wall: { units: number[]; line_cm: [number, number][]; queue?: boolean } }
  /** So does wire. */
  | { lay_wire: { units: number[]; line_cm: [number, number][]; queue?: boolean } }
  /** Those that are in the ground do not count as one any more, see `mines`. */
  | { lay_mines: { units: number[]; line_cm: [number, number][]; queue?: boolean } }
  | { resume_digging: { units: number[]; trench: number; queue?: boolean } }
  | { abandon_trench: { trench: number } }
  /** Units that cannot build ignore these two. */
  | {
      build: {
        units: number[];
        kind: string;
        at_cm: [number, number];
        towards_cm: [number, number];
        queue?: boolean;
      };
    }
  /** Goes on with an unfinished structure, or mends a damaged one. */
  | { resume_building: { units: number[]; structure: number; queue?: boolean } }
  | { abandon_structure: { structure: number } }
  /** These four are only for a match. This one is refused if it costs too much. */
  | { train: { structure: number; kind: string } }
  /** The place in the queue. The price comes back. */
  | { cancel_training: { structure: number; place: number } }
  /** Without a place, new units stay in front of the structure. */
  | { rally: { structure: number; at_cm?: [number, number] } }
  /** Tears an enemy structure down. Those who cannot do anything to it go along. */
  | { raze: { units: number[]; structure: number; queue?: boolean; together?: boolean } }
  /** Only the first unit that fits goes in. */
  | { enter: { units: number[]; structure: number; queue?: boolean } }
  /** Units that cannot repair vehicles ignore this. It has to be a damaged one of theirs. */
  | { mend: { units: number[]; target: number; queue?: boolean } }
  /** Obeyed only in scenarios marked `sandbox`. */
  | { explode: { at_cm: [number, number]; radius_cm: number; depth_cm: number } }
  /** So is this. Creatures set off for the nearest enemy. */
  | { spawn: { kind: string; at_cm: [number, number] } }
  /** And this. Without fog everybody knows everything. */
  | { fog: { on: boolean } };

/** Questions that change nothing. See `crates/sim/src/query.rs`. */
export type Query =
  /** Where units are going, for `decodeRoutes`. */
  | { routes: { units: number[] } }
  /** All unfinished trenches, low walls, wire and minefields, for `decodeTrenches`. */
  | "trenches"
  /** What a trench along this line would be, for `decodeTrenches`. */
  | { trench_preview: { player: number; line_cm: [number, number][] } }
  /** The same for a low wall, for `decodeWallPreview`. */
  | { wall_preview: { player: number; line_cm: [number, number][] } }
  /** And for wire, for the same. */
  | { wire_preview: { player: number; line_cm: [number, number][] } }
  /** And for mines, with how many of them instead of metres. */
  | { mine_preview: { player: number; line_cm: [number, number][] } }
  /** The mines that the player knows of, for `decodeMines`. */
  | "mines"
  /** Everything built or planned, for `decodeStructures`. */
  | "structures"
  /** How the battle stands, for `decodeBattle`. */
  | "battle"
  /** How far that has come what a unit digs or builds, for `decodeWork`. */
  | { work: { unit: number } }
  /** Whether a structure can be put here, for `decodeSite`. */
  | {
      site_preview: {
        player: number;
        kind: string;
        at_cm: [number, number];
        towards_cm: [number, number];
      };
    }
  /** Where units would take up position at a point, for `decodePlaces`. */
  | {
      places: {
        player: number;
        units: number[];
        to_cm: [number, number];
        towards_cm?: [number, number];
        queue?: boolean;
      };
    }
  /** What the ground is worth as cover to a unit, for `decodeWorth`. */
  | { cover: { unit: number | null; at_cm: [number, number]; reach: number } }
  /** Everyone's place and whose it is, for `decodeWorth`. */
  | "claims"
  /** Who aims at whom, for `decodeLinesOfFire`. */
  | "lines_of_fire"
  /** How well units could hurt an enemy, for `decodeChance`. */
  | { harm: { units: number[]; target: number } }
  /** What would come of firing at a place, for `decodeFirings`. */
  | { fire_at: { player: number; units: number[]; at_cm: [number, number]; queue?: boolean } }
  /** The places that units were told to fire at, for the same. */
  | { fired_at: { units: number[] } }
  /** The smoke that the player knows of, for `decodeSmoke`. */
  | "smoke"
  /** What an order to throw something would come to, for `decodePlan`. */
  | {
      throw_at: {
        what: Load;
        player: number;
        units: number[];
        at_cm: [number, number];
        towards_cm?: [number, number];
        queue?: boolean;
      };
    }
  /** How long units have to wait until they can do that again, for `decodeWaits`. */
  | { throw_waits: { what: Load; units: number[] } }
  /** Where the units of a player fall back to, for `decodeRefuge`. */
  | { refuge: { player: number } }
  /** Where units can get to, for `OpenGround`. */
  | { open_to: { units: number[] } };

export interface UnitKind {
  name: string;
  /** What it is for, in one sentence. */
  about: string;
  /** Of one member's body. */
  radius_cm: number;
  /** Whether it can dig trenches. */
  digs: boolean;
  /** Whether it can put up structures. */
  can_build: boolean;
  /** It turns into what it builds. */
  used_up: boolean;
  /** Nobody meets it anywhere else. */
  only_in_matches: boolean;
  /** Whether it obeys an order to fall back. */
  falls_back: boolean;
  /** Without orders it goes for whoever shoots at it or near it, unless it was told to stop. */
  answers_fire: boolean;
  /** Whether it can repair vehicles. */
  repairs: boolean;
  /** Whether it is a vehicle. */
  steers: boolean;
  /** Whether it can go inside structures. */
  can_garrison: boolean;
  /** Whether it goes through the tunnels of its side. */
  uses_tunnels?: boolean;
  /** What it builds are tunnel mouths, and nothing else. */
  digs_tunnels?: boolean;
  /** Whether its members look for cover where they are sent. */
  uses_cover: boolean;
  /** The name of a class in `data/movement.json`, like "foot", "tracks" or "hover". */
  movement: string;
  /** Whether anybody in it has a weapon that can be fired at a place. */
  fires_at_places: boolean;
  /** Whether it can lay smoke, by hand or with a gun. */
  smoke: boolean;
  /** How far it throws grenades, how far those reach and how long it waits for the next, or null. */
  grenades: { range_cm: number; blast_cm: number; wait_s: number } | null;
  /** How many there are at full strength. */
  members: number;
  /** How far it sees. */
  sees_m: number;
  /** It goes after enemies this close by itself, or 0. */
  charges_cm: number;
  /** It climbs on large machines and rides along. */
  clings?: boolean;
  /** Goes for those first who can hardly hurt it. */
  picks_harmless?: boolean;
  /**
   * How many of them it takes for each one who defends a trench before they
   * charge into it, in percent, or 0 if they never do. Whoever is under heavy
   * fire counts only this much.
   */
  assault_percent: number;
  assault_low_percent: number;
  /** Whether it gets better by fighting. */
  learns: boolean;
  armour: [front: number, side: number, back: number];
  /** Indices into the weapons, with how many of them it has. The first is the most important. */
  weapons: [weapon: number, count: number][];
  /**
   * The kind of what goes along with them and feeds a gun, or null. It is not one
   * of the members, and without it the gun fires more slowly.
   */
  companion: number | null;
  /** How long that gun takes to reload without it, or 100. */
  unfed_reload_percent: number;
}

export interface WeaponKind {
  name: string;
  range_cm: number;
  /** It cannot hit anything closer than this. */
  min_range_cm: number;
  /** How far round it can fire without being turned, or 360. */
  arc_deg: number;
  /** Radius of its explosion, or 0. */
  blast_cm: number;
  /** Whether it can be ordered to fire at a place. */
  at_places: boolean;
  /** Only reaches those who are right next to it. */
  melee: boolean;
  /** Whoever strikes with it blows up, and is gone then. */
  spends_itself: boolean;
  /** Whether it fires over obstacles, at what others see. */
  lobs: boolean;
  /** How long it takes to set up after a move, or 0. */
  setup_ms: number;
}

/** What it takes to do that much, if it is not the same from the front in the open. */
export type Catch = "only_side" | "only_back" | "better_side" | "better_back" | "up_close";

/** Something to shoot at, and how good every kind of unit is at it. */
export interface Target {
  /** Those with cover, armour and health alike are one target. Empty if it is a structure. */
  kinds: number[];
  structure: number | null;
  /** The quickest first. */
  by: { kind: number; effect: Harm; catch: Catch | null }[];
}

/**
 * A hole in a wall and where somebody stands at it, in centimetres to the right
 * and to the front of the middle, and which way they face.
 */
export type Opening = [right: number, front: number, facesRight: number, facesFront: number];

export interface StructureKind {
  name: string;
  /** What it is for, in a sentence. */
  about: string;
  /** Whether anybody can put one up in this battle. */
  may_build: boolean;
  /** Nobody can put it up anywhere else. */
  only_in_matches: boolean;
  /** For how many seconds one person would work on it. */
  build_s: number;
  /** Once begun it is finished without anybody. */
  grows?: boolean;
  /** Whoever goes in at one comes out at another of the same side. */
  tunnel?: boolean;
  width_cm: number;
  /** From the front to the back. */
  depth_cm: number;
  height_cm: number;
  /** Above its floor. */
  port_height_cm: number;
  /** How far round someone at a port can see and hit. */
  port_arc_deg: number;
  /** One for everyone who fits inside. Nobody can go into a building that has none. */
  ports: Opening[];
  /** Where people go in and out, one step in front of it. Null if nobody can. */
  door: Opening | null;
  /** Where those stand who have come in to clear it, to the right and to the front. */
  places?: [right: number, front: number][];
  /** The kinds of units that can do something to its walls. */
  razed_by?: number[];
  /** What it shoots with by itself once it is finished, or null. */
  gun?: StructureGun | null;
}

export interface StructureGun {
  /** Index into the weapons. */
  weapon: number;
  /** Where its shots come from: from the middle, and above the floor. */
  at_cm: [right: number, front: number, up: number];
  /** What it does to each of `BattleInfo.targets`, or null for walls. */
  harms: (Harm | null)[];
}

/** The place that a player has to hold until all waves are beaten. */
export interface Hold {
  player: number;
  at_cm: [number, number];
  radius_cm: number;
  /** How long the enemy has to have it to themselves. */
  seconds: number;
}

/** What units get for fighting. */
export interface Level {
  name: string;
  /** How long that takes, all together. */
  after_s: number;
  /** How often they hit, compared to those without any level. */
  hit_percent: number;
  /** What a hit does to them. Only for a side that learns together. */
  shrugs_off_percent?: number;
}

/** One of those who play a match. Kinds are indices, as in a snapshot. */
export interface MatchSide {
  player: number;
  /** Its name in `data/sides.json`. */
  side: string;
  about: string;
  computer: boolean;
  base_cm: [number, number];
  /** The kind of structure that it stands and falls with. */
  main: number;
  most_heads: number;
  builds: { structure: number; supplies: number; needs: Need[] }[];
  trains: { structure: number; units: Course[] }[];
  /** Its levels, if all of it learns from what each of its units lives through. */
  learns?: Level[] | null;
}

/** So many finished structures of a kind, which have to stand before something can be begun. */
export interface Need {
  structure: number;
  count: number;
}

/** Something that can be trained in a structure, `count` units at once for that price. */
export interface Course {
  unit: number;
  supplies: number;
  seconds: number;
  count: number;
  /** How many units of this kind there can be at a time, with those that wait. */
  most: number | null;
  needs: Need[];
}

/** What does not change while a match goes on. The rest is in `Snapshot.ledger`. */
export interface Match {
  sides: MatchSide[];
  points: { name: string; at_cm: [number, number]; income: number }[];
  /** How close to a point somebody has to be, and for how long, to take it. */
  radius_cm: number;
  take_s: number;
  most_queued: number;
}

export interface BattleInfo {
  map_size_m: number;
  /** Null if this is no match. */
  skirmish: Match | null;
  /** Null if the battle cannot be won or lost. */
  hold: Hold | null;
  /** What the player is told at the start. May be empty. */
  briefing: string;
  /** Whether test commands such as `explode` are obeyed. */
  sandbox: boolean;
  /** Indexed by the kind number in a snapshot. */
  unit_kinds: UnitKind[];
  /** Indexed by the weapon number in a snapshot. */
  weapons: WeaponKind[];
  /** Indexed by the kind number in a `Structure`. */
  structures: StructureKind[];
  /** What engineers may lay along a line in this battle, besides trenches. */
  may_lay: string[];
  /** The lowest first. Beginners are below it. */
  levels: Level[];
  /** Soldiers first, then other units by their armour, then structures. */
  targets: Target[];
}

export interface Report {
  scenario: string;
  seed: number;
  tick: number;
  passed: boolean;
  /** Null while it goes on, or if it cannot be won. */
  outcome: "won" | "lost" | null;
  /** Only of a match. */
  skirmish?: {
    over: boolean;
    /** Null while it goes on, or if they fell together. */
    winner: number | null;
    every_s: number;
    sides: {
      player: number;
      side: string;
      spent: number;
      supplies: number;
      lost: number;
      killed: number;
      /** How many points it had at the start, and again after every `every_s`. */
      points: number[];
      /** The unit that has killed the most. Null if none has killed anybody. */
      best: { kind: string; killed: number; stands: boolean } | null;
      /** How much there was of its main building at the worst moment, and in which tick. */
      least_percent: number;
      least_at: number;
    }[];
    /** Every time that a point got another owner, in this order. */
    taken: { tick: number; point: number; owner: number | null }[];
  };
  /** `started` counts everyone who has been on the map. */
  players: { player: number; started: number; lost: number }[];
  assertions: { assertion: unknown; passed: boolean }[];
  /** [tick, hash as hex] */
  hashes: [number, string][];
}

interface Exports {
  memory: WebAssembly.Memory;
  init(): void;
  panic_ptr(): number;
  panic_len(): number;
  input(len: number): number;
  text_ptr(): number;
  text_len(): number;
  load(split: number, len: number, overrideSeed: number, seed: bigint): number;
  command(len: number, player: number): number;
  stand_still(on: number): void;
  step(ticks: number): void;
  tick(): number;
  snapshot(): number;
  snapshot_ptr(): number;
  terrain(): number;
  terrain_ptr(): number;
  watch_as(player: number): void;
  map(): number;
  eyes(): number;
  eyes_ptr(): number;
  begin_ground(): number;
  change_ground(): number;
  look(): number;
  known_terrain(): number;
  picture(): number;
  picture_ptr(): number;
  query(len: number): number;
  answer_ptr(): number;
  answer_len(): number;
  report(): void;
  replay(): void;
  hash(): void;
  info(): void;
}

/**
 * A scenario that says it is `like` another takes everything from that which it
 * does not say itself. `read` gets the text of another one by its name.
 */
export async function completeScenario(
  text: string,
  read: (name: string) => Promise<string>,
): Promise<string> {
  const { like, ...own } = JSON.parse(text) as { like?: string };
  if (like === undefined) return text;
  return JSON.stringify({ ...JSON.parse(await read(like)), ...own });
}

/** Joins the files in `data/` the way the simulation expects, keyed by file name. */
export function joinData(files: Record<string, string>): string {
  const entries = Object.entries(files).map(([path, text]) => {
    const name = path.replace(/^.*\/|\.json$/g, "");
    return `${JSON.stringify(name)}:${text}`;
  });
  return `{${entries.join(",")}}`;
}

/** Texts and numbers on their way into the module and out of it. */
class Instance {
  readonly wasm: Exports;
  readonly #encoder = new TextEncoder();
  readonly #decoder = new TextDecoder();

  constructor(wasm: Exports) {
    this.wasm = wasm;
  }

  static async create(source: BufferSource): Promise<Instance> {
    const { instance } = await WebAssembly.instantiate(source, {});
    const wasm = instance.exports as unknown as Exports;
    wasm.init();
    return new Instance(wasm);
  }

  /** Returns the length of each in bytes. */
  putText(...texts: string[]): number[] {
    const parts = texts.map((text) => this.#encoder.encode(text));
    this.put(...parts);
    return parts.map(({ length }) => length);
  }

  /** Puts these into the input, one after the other. */
  put(...parts: Uint8Array[]): void {
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    const address = this.wasm.input(length);
    const target = new Uint8Array(this.wasm.memory.buffer, address, length);
    let at = 0;
    for (const part of parts) {
      target.set(part, at);
      at += part.length;
    }
  }

  /** A copy of what the module has written, in `reuse` if that is large enough. It may be longer. */
  copy(address: number, bytes: number, reuse?: ArrayBuffer): ArrayBuffer {
    const buffer = reuse && reuse.byteLength >= bytes ? reuse : new ArrayBuffer(bytes);
    new Uint8Array(buffer).set(new Uint8Array(this.wasm.memory.buffer, address, bytes));
    return buffer;
  }

  text(): string {
    const { memory, text_ptr, text_len } = this.wasm;
    return this.#decoder.decode(new Uint8Array(memory.buffer, text_ptr(), text_len()));
  }

  check(ok: number): void {
    if (ok !== 1) throw new Error(this.text());
  }

  /** A Rust panic arrives as a bare trap. Attach the message it left behind. */
  guard<T>(call: () => T): T {
    try {
      return call();
    } catch (error) {
      if (!(error instanceof WebAssembly.RuntimeError)) throw error;
      const { memory, panic_ptr, panic_len } = this.wasm;
      const message = new Uint8Array(memory.buffer, panic_ptr(), panic_len());
      throw new Error(`simulation crashed: ${this.#decoder.decode(message)}`, { cause: error });
    }
  }
}

export class SimModule {
  readonly #module: Instance;

  private constructor(module: Instance) {
    this.#module = module;
  }

  static async create(source: BufferSource): Promise<SimModule> {
    return new SimModule(await Instance.create(source));
  }

  /** `data` comes from `joinData`. */
  load(data: string, scenario: string, seed?: bigint): void {
    this.#module.guard(() => {
      const [split = 0, rest = 0] = this.#module.putText(data, scenario);
      const { load } = this.#module.wasm;
      this.#module.check(load(split, split + rest, seed === undefined ? 0 : 1, seed ?? 0n));
    });
  }

  /**
   * From now on snapshots and answers contain only what this player can know.
   * Call it right after `load`. Without it they contain everything.
   */
  watchAs(player: number): void {
    this.#module.guard(() => this.#module.wasm.watch_as(player));
  }

  /**
   * For a battle that is paused: snapshots and answers then already contain what
   * was ordered for the next tick. The battle itself does not.
   */
  standStill(on: boolean): void {
    this.#module.guard(() => this.#module.wasm.stand_still(on ? 1 : 0));
  }

  /** Takes effect on the next tick to run. */
  command(player: number, action: Action): void {
    this.#module.guard(() => {
      const [length = 0] = this.#module.putText(JSON.stringify(action));
      this.#module.check(this.#module.wasm.command(length, player));
    });
  }

  step(ticks: number): void {
    this.#module.guard(() => this.#module.wasm.step(ticks));
  }

  get tick(): number {
    return this.#module.guard(() => this.#module.wasm.tick());
  }

  /** Copies the snapshot out, into `reuse` when it is large enough. */
  snapshot(reuse?: ArrayBuffer): ArrayBuffer {
    return this.#module.guard(() => {
      const words = this.#module.wasm.snapshot();
      return this.#module.copy(this.#module.wasm.snapshot_ptr(), words * 4, reuse);
    });
  }

  /**
   * Terrain chunks that changed since the last call, or everything on the
   * first call after `load`. This is how the ground is, whoever knows of it.
   * Read it with `TerrainField`, or let a `GroundModule` find out who does.
   */
  terrain(): ArrayBuffer | undefined {
    return this.#module.guard(() => this.#terrain(this.#module.wasm.terrain()));
  }

  /** The ground as it is on the map, before anybody dug or built. */
  map(): ArrayBuffer {
    return this.#module.guard(() => this.#terrain(this.#module.wasm.map())) as ArrayBuffer;
  }

  #terrain(words: number): ArrayBuffer | undefined {
    if (words === 0) return undefined;
    return this.#module.copy(this.#module.wasm.terrain_ptr(), words * 4);
  }

  /** What `GroundModule.look` needs to know of the player of `watchAs`. */
  eyes(): ArrayBuffer {
    return this.#module.guard(() => {
      const words = this.#module.wasm.eyes();
      return this.#module.copy(this.#module.wasm.eyes_ptr(), words * 4);
    });
  }

  query(query: Query): ArrayBuffer {
    return this.#module.guard(() => {
      const [length = 0] = this.#module.putText(JSON.stringify(query));
      this.#module.check(this.#module.wasm.query(length));
      const { answer_ptr, answer_len } = this.#module.wasm;
      return this.#module.copy(answer_ptr(), answer_len() * 4);
    });
  }

  report(): Report {
    return JSON.parse(this.#text("report")) as Report;
  }

  info(): BattleInfo {
    return JSON.parse(this.#text("info")) as BattleInfo;
  }

  replay(): string {
    return this.#text("replay");
  }

  hash(): string {
    return this.#text("hash");
  }

  #text(call: "report" | "info" | "replay" | "hash"): string {
    return this.#module.guard(() => {
      this.#module.wasm[call]();
      return this.#module.text();
    });
  }
}

/**
 * Finds out which ground a player sees, and how they know the rest. That takes
 * too long to be done between two ticks, so it is another instance of the
 * module, for a thread of its own.
 */
export class GroundModule {
  readonly #module: Instance;

  private constructor(module: Instance) {
    this.#module = module;
  }

  static async create(source: BufferSource): Promise<GroundModule> {
    return new GroundModule(await Instance.create(source));
  }

  /** Begins another battle. Takes `SimModule.map`. */
  begin(map: ArrayBuffer): void {
    this.#give("begin_ground", map);
  }

  /** Takes `SimModule.terrain`. */
  change(terrain: ArrayBuffer): void {
    this.#give("change_ground", terrain);
  }

  /** Takes `SimModule.eyes`. */
  look(eyes: ArrayBuffer): void {
    this.#give("look", eyes);
  }

  #give(to: "begin_ground" | "change_ground" | "look", what: ArrayBuffer): void {
    this.#module.guard(() => {
      this.#module.put(new Uint8Array(what));
      this.#module.check(this.#module.wasm[to]());
    });
  }

  /** Like `SimModule.terrain`, but as the player knows it. */
  terrain(): ArrayBuffer | undefined {
    return this.#module.guard(() => {
      const words = this.#module.wasm.known_terrain();
      if (words === 0) return undefined;
      return this.#module.copy(this.#module.wasm.terrain_ptr(), words * 4);
    });
  }

  /** Two bytes for each cell: how well it is seen, and the ground around it. */
  picture(reuse?: ArrayBuffer): Uint8Array<ArrayBuffer> {
    return this.#module.guard(() => {
      const bytes = this.#module.wasm.picture();
      const buffer = this.#module.copy(this.#module.wasm.picture_ptr(), bytes, reuse);
      // The size of the map is worked out from the length.
      return new Uint8Array(buffer, 0, bytes);
    });
  }
}
