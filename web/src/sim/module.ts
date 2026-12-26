/** Typed wrapper around the WASM exports. Used by the worker and by Node tools. */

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
  /** Units without a weapon for it, or out of range, ignore this. */
  | { fire_at: { units: number[]; at_cm: [number, number]; queue?: boolean } }
  /** Units that cannot dig ignore these two. */
  | { dig: { units: number[]; line_cm: [number, number][]; queue?: boolean } }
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
  /** Only the first unit that fits goes in. */
  | { enter: { units: number[]; structure: number; queue?: boolean } }
  /** Obeyed only in scenarios marked `sandbox`. */
  | { explode: { at_cm: [number, number]; radius_cm: number; depth_cm: number } }
  /** So is this. Creatures set off for the nearest enemy. */
  | { spawn: { kind: string; at_cm: [number, number] } };

/** Questions that change nothing. See `crates/sim/src/query.rs`. */
export type Query =
  /** Where units are going, for `decodeRoutes`. */
  | { routes: { units: number[] } }
  /** All unfinished trenches, for `decodeTrenches`. */
  | "trenches"
  /** What a trench along this line would be, for `decodeTrenches`. */
  | { trench_preview: { player: number; line_cm: [number, number][] } }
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
  /** Where units can get to, for `OpenGround`. */
  | { open_to: { units: number[] } };

export interface UnitKind {
  name: string;
  /** Of one member's body. */
  radius_cm: number;
  /** Whether it can dig trenches. */
  digs: boolean;
  /** Whether it can put up structures. */
  can_build: boolean;
  /** Whether it can go inside them. */
  can_garrison: boolean;
  /** Whether its members look for cover where they are sent. */
  uses_cover: boolean;
  /** Whether anybody in it has a weapon that can be fired at a place. */
  fires_at_places: boolean;
  /** How many there are at full strength. */
  members: number;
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
}

export interface StructureKind {
  name: string;
  width_cm: number;
  /** From the front to the back, where the door is. */
  depth_cm: number;
  height_cm: number;
  /** Above its floor. */
  port_height_cm: number;
  /** How far round someone at a port can see and hit. */
  port_arc_deg: number;
  /**
   * One for everyone who fits inside: where that person is, in centimetres to
   * the right and to the front of its middle, and which way they face.
   */
  ports: [right: number, front: number, facesRight: number, facesFront: number][];
}

/** The place that a player has to hold until all waves are beaten. */
export interface Hold {
  player: number;
  at_cm: [number, number];
  radius_cm: number;
  /** How long the enemy has to have it to themselves. */
  seconds: number;
}

export interface BattleInfo {
  map_size_m: number;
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
}

export interface Report {
  scenario: string;
  seed: number;
  tick: number;
  passed: boolean;
  /** Null while it goes on, or if it cannot be won. */
  outcome: "won" | "lost" | null;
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

export class SimModule {
  readonly #wasm: Exports;
  readonly #encoder = new TextEncoder();
  readonly #decoder = new TextDecoder();

  private constructor(wasm: Exports) {
    this.#wasm = wasm;
  }

  static async create(source: BufferSource): Promise<SimModule> {
    const { instance } = await WebAssembly.instantiate(source, {});
    const wasm = instance.exports as unknown as Exports;
    wasm.init();
    return new SimModule(wasm);
  }

  /** `data` comes from `joinData`. */
  load(data: string, scenario: string, seed?: bigint): void {
    const [a, b] = [this.#encoder.encode(data), this.#encoder.encode(scenario)];
    const length = a.length + b.length;
    this.#guard(() => {
      const address = this.#wasm.input(length);
      const target = new Uint8Array(this.#wasm.memory.buffer, address, length);
      target.set(a);
      target.set(b, a.length);
      this.#check(this.#wasm.load(a.length, length, seed === undefined ? 0 : 1, seed ?? 0n));
    });
  }

  /**
   * For a battle that is paused: snapshots and answers then already contain what
   * was ordered for the next tick. The battle itself does not.
   */
  standStill(on: boolean): void {
    this.#guard(() => this.#wasm.stand_still(on ? 1 : 0));
  }

  /** Takes effect on the next tick to run. */
  command(player: number, action: Action): void {
    const bytes = this.#encoder.encode(JSON.stringify(action));
    this.#guard(() => {
      const address = this.#wasm.input(bytes.length);
      new Uint8Array(this.#wasm.memory.buffer, address, bytes.length).set(bytes);
      this.#check(this.#wasm.command(bytes.length, player));
    });
  }

  step(ticks: number): void {
    this.#guard(() => this.#wasm.step(ticks));
  }

  get tick(): number {
    return this.#guard(() => this.#wasm.tick());
  }

  /** Copies the snapshot out, into `reuse` when it is large enough. */
  snapshot(reuse?: ArrayBuffer): ArrayBuffer {
    return this.#guard(() => {
      const words = this.#wasm.snapshot();
      const source = new Int32Array(this.#wasm.memory.buffer, this.#wasm.snapshot_ptr(), words);
      const bytes = source.byteLength;
      const buffer = reuse && reuse.byteLength >= bytes ? reuse : new ArrayBuffer(bytes);
      new Int32Array(buffer, 0, words).set(source);
      return buffer;
    });
  }

  /**
   * Terrain chunks that changed since the last call, or everything on the
   * first call after `load`. Read it with `TerrainField`.
   */
  terrain(): ArrayBuffer | undefined {
    return this.#guard(() => {
      const words = this.#wasm.terrain();
      if (words === 0) return undefined;
      const { memory, terrain_ptr } = this.#wasm;
      return new Int32Array(memory.buffer, terrain_ptr(), words).slice().buffer;
    });
  }

  query(query: Query): ArrayBuffer {
    const bytes = this.#encoder.encode(JSON.stringify(query));
    return this.#guard(() => {
      const address = this.#wasm.input(bytes.length);
      new Uint8Array(this.#wasm.memory.buffer, address, bytes.length).set(bytes);
      this.#check(this.#wasm.query(bytes.length));
      const { memory, answer_ptr, answer_len } = this.#wasm;
      return new Int32Array(memory.buffer, answer_ptr(), answer_len()).slice().buffer;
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
    return this.#guard(() => {
      this.#wasm[call]();
      return this.#readText();
    });
  }

  #readText(): string {
    const { memory, text_ptr, text_len } = this.#wasm;
    return this.#decoder.decode(new Uint8Array(memory.buffer, text_ptr(), text_len()));
  }

  #check(ok: number): void {
    if (ok !== 1) throw new Error(this.#readText());
  }

  /** A Rust panic arrives as a bare trap. Attach the message it left behind. */
  #guard<T>(call: () => T): T {
    try {
      return call();
    } catch (error) {
      if (!(error instanceof WebAssembly.RuntimeError)) throw error;
      const { memory, panic_ptr, panic_len } = this.#wasm;
      const message = new Uint8Array(memory.buffer, panic_ptr(), panic_len());
      throw new Error(`simulation crashed: ${this.#decoder.decode(message)}`, { cause: error });
    }
  }
}
