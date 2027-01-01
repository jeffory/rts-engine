/** Reads the layout written by `crates/sim/src/snapshot.rs`. Keep them in step. */

import { decodeLedgers, type Ledger } from "./ledger.ts";

export const SNAPSHOT_VERSION = 30;
export const HEADER_WORDS = 8;
export const COLUMNS = 8;
export const EVENT_WORDS = 8;
export const MARK_WORDS = 5;

const METRES = 1 / 65536;
const NO_WEAPON = 255;

/** What one entry of the `packed` column holds. The kind is that of the unit. */
export const kindIn = (packed: number): number => packed & 0xff;
/** What goes along with the people of a unit is something else than they are. */
export const isCompanion = (packed: number): boolean => (packed & 0xff00) !== 0;
export const ownKindIn = (packed: number): number =>
  isCompanion(packed) ? ((packed >>> 8) & 0xff) - 1 : kindIn(packed);
/** The bit above it and the last one of these eight belong to the order, those between are the role. */
export const ownerIn = (packed: number): number => (packed >>> 16) & 0xf;
/** What somebody does who clears a structure. */
export const Role = {
  None: 0,
  /** Waits beside the door, or keeps the others covered. */
  Beside: 1,
  /** Shoots in from there. */
  Doorway: 2,
  /** Is inside to clear it. Those who hold it are inside without a role. */
  Inside: 3,
} as const;
export type Role = (typeof Role)[keyof typeof Role];
export const roleIn = (packed: number): Role => ((packed >>> 21) & 3) as Role;
/** Digging or building. */
export const isWorking = (packed: number): boolean => (packed & (1 << 24)) !== 0;
/** Under so much fire that it moves and shoots worse. */
export const isSuppressed = (packed: number): boolean => (packed & (2 << 24)) !== 0;
export const isPinned = (packed: number): boolean => (packed & (4 << 24)) !== 0;
/** Has somebody to shoot at. */
export const hasTarget = (packed: number): boolean => (packed & (8 << 24)) !== 0;
/** In a structure, at one of its ports. */
export const isInside = (packed: number): boolean => (packed & (16 << 24)) !== 0;

/** What a unit was told to do. `Hold` is to fire at a place, but it cannot now. */
export const Order = {
  None: 0,
  Move: 1,
  Attack: 2,
  Dig: 3,
  Build: 4,
  Enter: 5,
  FireAt: 6,
  Hold: 7,
  Patrol: 8,
  Guard: 9,
  Smoke: 10,
  LayWall: 11,
  LayWire: 13,
  LayMines: 14,
  Grenade: 15,
  FallBack: 16,
  Mend: 17,
  /** An attack as well, while they run into a trench. */
  Charge: 18,
  /** Tears an enemy structure down. */
  Raze: 19,
  /** The same, but it stands still until the others of its group are there. */
  Wait: 20,
  /** Goes into a tunnel. */
  Pass: 21,
} as const;
export type Order = (typeof Order)[keyof typeof Order];
/** Whether it is about something that engineers finish bit by bit. */
export const isWork = (order: Order | undefined): boolean =>
  order === Order.Dig || order === Order.Build || order === Order.Mend || isLaying(order);
/** The same for what is laid along a line, which has the signs and sounds of digging. */
export const isLaying = (order: Order | undefined): boolean =>
  order === Order.LayWall || order === Order.LayWire || order === Order.LayMines;
/** Its two highest bits had no more room beside the others. */
export const orderIn = (packed: number): Order =>
  ((packed >>> 29) | ((packed >>> 20) & 8) | ((packed >>> 16) & 16)) as Order;

/** What one entry of the `state` column holds. The first two are in percent. */
export const healthIn = (state: number): number => state & 0x7f;
/** A grenade has just gone off next to them, and they can do nothing. */
export const isDazed = (state: number): boolean => (state & (1 << 7)) !== 0;
export const suppressionIn = (state: number): number => (state >>> 8) & 0x7f;
/** With their gun on the edge of a trench, a wall or the like. */
export const isResting = (state: number): boolean => (state & (1 << 15)) !== 0;
/** Index into `BattleInfo.weapons`, or 255 for nobody's. */
export const weaponIn = (state: number): number => (state >>> 16) & 0xff;
/** What is being done about a gun that has to be set up. */
export const Gun = { packed: 0, settingUp: 1, ready: 2, packingUp: 3 } as const;
export type Gun = (typeof Gun)[keyof typeof Gun];
export const gunIn = (state: number): Gun => (state >>> 30) as Gun;
/** How far it is set up, from 0 to 1. */
export const gunUpIn = (state: number): number => ((state >>> 24) & 63) / 63;

interface Happening {
  tick: number;
  /** Index into `BattleInfo.weapons`, or 255. */
  weapon: number;
  /** The entity that did it, or that died. -1 for a shot of somebody out of sight. */
  entity: number;
  /** Where it happened, in metres. */
  x: number;
  z: number;
}

/** A side of a vehicle where its armour is thinner than in front. */
export type WeakSide = "side" | "back";
const WEAK: readonly (WeakSide | undefined)[] = [undefined, "side", "back"];

/** What somebody throws. Those who fire smoke from a gun count as well. */
export const Thrown = {
  Smoke: 0,
  /** It lands in the open. */
  Grenade: 1,
  /** It goes into a structure. */
  Inside: 2,
} as const;
export type Thrown = (typeof Thrown)[keyof typeof Thrown];

/** Something to see that is over as soon as it has happened. */
export type BattleEvent = Happening &
  (
    | {
        type: "shot";
        toX: number;
        toZ: number;
        hit: boolean;
        /** Where it hit a vehicle, if it did more harm there than in front. */
        weak?: WeakSide | undefined;
        /** At somebody who flies high up. */
        high?: boolean | undefined;
        /** The structure that shoots by itself, if it was one. Then the entity is -1. */
        structure?: number;
      }
    /** A shell on its way, which lands after a number of seconds. */
    | { type: "launch"; toX: number; toZ: number; seconds: number }
    /** `high` if that was up where the aircraft are. */
    | { type: "blast"; high?: boolean | undefined }
    | {
        type: "death";
        kind: number;
        owner: number;
        heading: number;
        /** Nothing hit it. It is a companion that went out with the last of its people. */
        shutDown?: boolean;
      }
    /** A structure fell down. The kind is an index into `BattleInfo.structures`. */
    | { type: "collapse"; kind: number; heading: number }
    /**
     * Somebody begins to throw something, which comes down after some seconds and
     * goes off after `bursts`. The weapon is the one that a grenade counts as, or
     * the gun that fires smoke.
     */
    | {
        type: "throw";
        what: Thrown;
        toX: number;
        toZ: number;
        seconds: number;
        bursts: number;
      }
    /** It goes off inside the structure with that id. */
    | { type: "burst"; structure: number }
    /** Somebody has come across the wreck of a vehicle that nobody saw go. */
    | { type: "wreck"; kind: number; owner: number; heading: number }
    /** One of our units is shot at by somebody out of sight. The heading is roughly where from. */
    | { type: "alarm"; unit: number; heading: number }
  );

/** Whether something that is thrown comes out of a gun, as some smoke does. */
export const isFired = ({ what, weapon }: BattleEvent & { type: "throw" }): boolean =>
  what === Thrown.Smoke && weapon !== NO_WEAPON;

/** Where an enemy unit was when we lost sight of it. */
export interface Mark {
  unit: number;
  /** Index into `BattleInfo.unit_kinds`. */
  kind: number;
  x: number;
  z: number;
  /** When it was seen last. */
  tick: number;
}

/** What a unit has got for its fights. */
export interface Learned {
  /** From 1 on. The one before it in `BattleInfo.levels` says what that is. */
  level: number;
  /** How far it is to the next one. Of an enemy that is always 0. */
  percent: number;
}

export interface Snapshot {
  readonly buffer: ArrayBuffer;
  readonly tick: number;
  readonly count: number;
  /** Differs from the last one whenever something that we know of a trench plan changed. */
  readonly trenchChanges: number;
  /** The same for structures, planned or built. */
  readonly structureChanges: number;
  /** Ascending. */
  readonly ids: Int32Array;
  readonly unitIds: Int32Array;
  readonly packed: Int32Array;
  readonly state: Int32Array;
  /** What happened since the snapshot before this one. */
  readonly events: readonly BattleEvent[];
  readonly marks: readonly Mark[];
  /** By unit. Beginners are not there, and enemies only as long as they are in sight. */
  readonly learned: ReadonlyMap<number, Learned>;
  /** What we have, and who has which point. Only in a match. */
  readonly ledger?: Ledger | undefined;
  /** The same of every side, if nobody plays one here. Otherwise it is only ours. */
  readonly ledgers: readonly Ledger[];
  xOf(index: number): number;
  zOf(index: number): number;
  /** The kind of unit that it belongs to. */
  kindOf(index: number): number;
  ownerOf(index: number): number;
  /** Which way it faces, as a vector of length 1. */
  facingXOf(index: number): number;
  facingZOf(index: number): number;
  /**
   * Which way its turret points, or the middle of the arc of a gun that is not
   * packed, or else where it faces. The same kind of vector.
   */
  turretXOf(index: number): number;
  turretZOf(index: number): number;
}

/** The two halves of a vector of length 1 in one word. */
const eastOf = (packed: number): number => ((packed << 16) >> 16) / 16384;
const southOf = (packed: number): number => (packed >> 16) / 16384;

export function decodeSnapshot(buffer: ArrayBuffer): Snapshot {
  const header = new Int32Array(buffer, 0, HEADER_WORDS);
  const [version, tick = 0, count = 0, trenchChanges = 0, happened = 0] = header;
  const [structureChanges = 0, marked = 0, last = 0] = header.subarray(5);
  const [better, told] = [last & 0xffff, last >>> 16];
  if (version !== SNAPSHOT_VERSION) {
    throw new Error(`snapshot version ${version}, expected ${SNAPSHOT_VERSION}: rebuild the WASM`);
  }
  const column = (index: number) =>
    new Int32Array(buffer, (HEADER_WORDS + index * count) * 4, count);
  const [ids, x, z] = [column(0), column(1), column(2)];
  const [unitIds, packed, facing, state] = [column(3), column(4), column(5), column(6)];
  const turret = column(7);
  const after = HEADER_WORDS + COLUMNS * count;
  const events = new Int32Array(buffer, after * 4, happened * EVENT_WORDS);
  const marks = new Int32Array(buffer, (after + happened * EVENT_WORDS) * 4, marked * MARK_WORDS);
  const learned = new Int32Array(buffer, marks.byteOffset + marks.byteLength, better);
  const known = new Int32Array(buffer, learned.byteOffset + learned.byteLength, told);
  const ledgers = decodeLedgers(known);
  return {
    buffer,
    tick,
    count,
    trenchChanges,
    structureChanges,
    ids,
    unitIds,
    packed,
    state,
    events: Array.from({ length: happened }, (_, i) => decodeEvent(events, i * EVENT_WORDS)),
    marks: Array.from({ length: marked }, (_, i) => decodeMark(marks, i * MARK_WORDS)),
    learned: new Map(Array.from(learned, decodeLearned)),
    ledger: ledgers[0],
    ledgers,
    xOf: (i) => (x[i] ?? 0) * METRES,
    zOf: (i) => (z[i] ?? 0) * METRES,
    kindOf: (i) => kindIn(packed[i] ?? 0),
    ownerOf: (i) => ownerIn(packed[i] ?? 0),
    facingXOf: (i) => eastOf(facing[i] ?? 0),
    facingZOf: (i) => southOf(facing[i] ?? 0),
    turretXOf: (i) => eastOf(turret[i] ?? 0),
    turretZOf: (i) => southOf(turret[i] ?? 0),
  };
}

function decodeMark(words: Int32Array, at: number): Mark {
  const [unit = 0, kind = 0, x = 0, z = 0, tick = 0] = words.subarray(at, at + MARK_WORDS);
  return { unit, kind, x: x * METRES, z: z * METRES, tick };
}

const decodeLearned = (word: number): [unit: number, Learned] => [
  word & 0xffff,
  { level: (word >>> 16) & 0xff, percent: word >>> 24 },
];

function decodeEvent(words: Int32Array, at: number): BattleEvent {
  const [head = 0, tick = 0, entity = 0, ...rest] = words.subarray(at, at + EVENT_WORDS);
  const [x = 0, z = 0, toX = 0, toZ = 0] = rest.map((raw) => raw * METRES);
  const number = rest[4] ?? 0;
  const common = { tick, weapon: (head >>> 8) & 0xff, entity, x, z };
  const [hit, high] = [((head >>> 16) & 1) === 1, head >>> 17 === 1];
  const shot = { toX, toZ, hit, high, weak: WEAK[number] };
  switch (head & 0xff) {
    case 1:
      return { ...common, type: "shot", ...shot };
    case 10:
      return { ...common, type: "shot", ...shot, entity: -1, structure: entity };
    case 2:
      return { ...common, type: "launch", toX, toZ, seconds: number / 20 };
    case 3:
      return { ...common, type: "blast", high: number === 1 };
    case 5:
      return { ...common, type: "collapse", kind: number, heading: Math.atan2(toX, -toZ) };
    case 4:
    case 7: {
      const heading = Math.atan2(toX, -toZ);
      const what = { ...common, kind: kindIn(number), owner: ownerIn(number), heading };
      if ((head & 0xff) === 7) return { ...what, type: "wreck" };
      return { ...what, type: "death", shutDown: head >>> 16 === 1 };
    }
    case 6:
      return { ...common, type: "alarm", unit: entity, heading: Math.atan2(toX, -toZ) };
    case 8:
      return {
        ...common,
        ...{ type: "throw", what: (head >>> 16) as Thrown, toX, toZ },
        ...{ seconds: (number & 0xffff) / 20, bursts: (number >>> 16) / 20 },
      };
    case 9:
      return { ...common, type: "burst", structure: number };
    default:
      throw new Error(`unknown event ${head & 0xff}`);
  }
}
