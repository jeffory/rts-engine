/** Reads what `crates/sim/src/ledger.rs` adds to a snapshot in a match. Keep them in step. */

import type { Learned } from "./snapshot.ts";

const LEDGER_WORDS = 11;
const SCHOOL_WORDS = 5;
const METRES = 1 / 65536;
const TICKS_PER_SECOND = 20;

/** A place that brings supplies, in the order of `Match.points`. */
export interface PointState {
  /** Undefined as long as nobody has taken it. */
  owner: number | undefined;
  /** Who is taking it, and for how many seconds. */
  taker: number | undefined;
  held: number;
  /** Two are there, so nothing moves. */
  foughtOver: boolean;
}

/** One of our structures that has been told to train somebody, or where to send them. */
export interface School {
  /** The id of the structure. */
  structure: number;
  /** Kinds of units. The first is being trained. */
  queue: number[];
  /** For how many seconds that has been going on. */
  done: number;
  /** Where new units go, in metres. */
  rally: { x: number; z: number } | undefined;
}

export interface Ledger {
  supplies: number;
  /** All that was paid so far, without what came back. */
  spent: number;
  /** What they grow by in a minute. */
  income: number;
  heads: number;
  /** Heads that are being trained and already count. */
  coming: number;
  mostHeads: number;
  outcome: "won" | "lost" | undefined;
  /** What the whole side has learned, if it learns together. */
  learned: Learned;
  points: PointState[];
  schools: School[];
}

const player = (number: number): number | undefined => (number === 0 ? undefined : number - 1);

function decodePoint(word: number): PointState {
  return {
    owner: player(word & 15),
    taker: player((word >>> 4) & 15),
    held: (word >>> 16) / TICKS_PER_SECOND,
    foughtOver: (word & (1 << 8)) !== 0,
  };
}

/** One for each side that the snapshot is about, in the order of `Match.sides`. */
export function decodeLedgers(all: Int32Array): Ledger[] {
  const ledgers: Ledger[] = [];
  let at = 0;
  while (at < all.length) {
    const { ledger, words } = decodeLedger(all.subarray(at));
    ledgers.push(ledger);
    at += words;
  }
  return ledgers;
}

function decodeLedger(all: Int32Array): { ledger: Ledger; words: number } {
  const [supplies = 0, income = 0, heads = 0, coming = 0, mostHeads = 0] = all;
  const [stands = 0, pointCount = 0, schoolCount = 0, spent = 0] = all.subarray(5);
  const [level = 0, percent = 0] = all.subarray(9);
  const points = Array.from(all.subarray(LEDGER_WORDS, LEDGER_WORDS + pointCount), decodePoint);
  const schools: School[] = [];
  let at = LEDGER_WORDS + pointCount;
  while (schools.length < schoolCount) {
    const [structure = 0, done = 0, about = 0, x = 0, z = 0] = all.subarray(at);
    at += SCHOOL_WORDS;
    const waiting = about & 0xff;
    const queue = Array.from({ length: waiting }, (_, i) => {
      return ((all[at + (i >> 2)] ?? 0) >>> ((i & 3) * 8)) & 0xff;
    });
    at += Math.ceil(waiting / 4);
    const rally = about & (1 << 8) ? { x: x * METRES, z: z * METRES } : undefined;
    schools.push({ structure, queue, done: done / TICKS_PER_SECOND, rally });
  }
  const outcome = ([undefined, "won", "lost"] as const)[stands];
  const learned = { level, percent };
  const counted = { heads, coming, mostHeads, outcome, learned, points, schools };
  return { ledger: { supplies, spent, income, ...counted }, words: at };
}
