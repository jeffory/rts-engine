/** Every sound of the game, and how it behaves among the others. */

export interface SoundKind {
  /** How loud its files are played at best, from 0 to 1. */
  level: number;
  /** How many of it can be heard at once. */
  most: number;
  /** What it counts for when there are not enough voices for everything. */
  weight: number;
  /** Seconds between two of it. Closer together they are one. */
  gap: number;
  /** How much the pitch of one differs from the next, as a share. */
  pitch: number;
}

const kind = (level: number, most: number, weight: number, gap: number, pitch = 0.06) =>
  ({ level, most, weight, gap, pitch }) satisfies SoundKind;

/** The name is also that of its files: `rifle-1.mp3`, `rifle-2.mp3` and so on. */
export const SOUNDS = {
  rifle: kind(0.62, 6, 1, 0.035),
  "machine-gun": kind(0.62, 6, 1.2, 0.03, 0.04),
  autocannon: kind(0.75, 5, 1.6, 0.04, 0.05),
  "tank-gun": kind(1, 4, 5, 0.03),
  launcher: kind(0.95, 3, 3, 0.05),
  mortar: kind(0.7, 3, 2, 0.05),
  incoming: kind(0.55, 1, 2, 2.5),
  explosion: kind(1, 5, 4, 0.03, 0.09),
  "explosion-far": kind(0.95, 4, 3, 0.05, 0.09),
  wreck: kind(1, 2, 5, 0.1),
  collapse: kind(0.95, 2, 5, 0.2),
  "grenade-roll": kind(0.6, 2, 1, 0.2),
  "bunker-blast": kind(0.95, 3, 4, 0.1, 0.08),
  "boots-planks": kind(0.5, 2, 0.8, 0.6),
  impact: kind(0.45, 3, 0.4, 0.09, 0.1),
  dig: kind(0.45, 4, 0.5, 0.09, 0.09),
  hammer: kind(0.5, 3, 0.5, 0.11),
  timber: kind(0.45, 2, 0.5, 0.3),
  saw: kind(0.4, 2, 0.4, 0.45),
  sandbag: kind(0.5, 3, 0.5, 0.3, 0.08),
  stake: kind(0.7, 3, 0.5, 0.11),
  "wire-unroll": kind(0.4, 2, 0.5, 0.8),
  "wire-rattle": kind(0.45, 2, 0.8, 0.4, 0.08),
  "wire-crush": kind(0.7, 2, 1.5, 0.4, 0.08),
  "mine-arm": kind(0.55, 2, 0.6, 0.3),
  "mine-blast": kind(1, 3, 4, 0.05, 0.08),
  shriek: kind(0.45, 3, 1.6, 0.7, 0.1),
  slash: kind(0.6, 4, 1.2, 0.06, 0.1),
  "creature-death": kind(0.6, 3, 1.3, 0.08, 0.1),
  fall: kind(0.4, 3, 1, 0.15, 0.08),
  throw: kind(0.45, 2, 0.8, 0.15, 0.08),
  "smoke-pop": kind(0.7, 3, 1.6, 0.12, 0.08),
  "ui-select": kind(0.8, 1, 1, 0.03, 0.03),
  "ui-order": kind(0.75, 1, 1, 0.03, 0.03),
  "ui-refused": kind(0.5, 1, 1, 0.1, 0),
  "ui-placed": kind(0.9, 1, 1, 0.05, 0.03),
  "ui-finished": kind(0.7, 1, 1, 0.2, 0),
  "ui-wave": kind(0.65, 1, 3, 1, 0),
  "ui-won": kind(0.7, 1, 3, 1, 0),
  "ui-lost": kind(0.7, 1, 3, 1, 0),
} as const satisfies Record<string, SoundKind>;

export type SoundName = keyof typeof SOUNDS;
/** Answers to the player. They come from no place on the map. */
export type PageSound = Extract<SoundName, `ui-${string}`>;

export interface LoopKind {
  level: number;
  /** How long one round is. The file has a little more at both ends. */
  seconds: number;
  /** Metres per second at which it is loudest. */
  full: number;
}

export const LOOPS = {
  "engine-light": { level: 0.3, seconds: 8, full: 10 },
  "engine-heavy": { level: 0.4, seconds: 8, full: 5 },
  scuttle: { level: 0.3, seconds: 8, full: 7 },
  wind: { level: 0.16, seconds: 16, full: 0 },
  "smoke-hiss": { level: 0.3, seconds: 6, full: 0 },
} as const satisfies Record<string, LoopKind>;

export type LoopName = keyof typeof LOOPS;

const isSound = (name: string): name is SoundName => name in SOUNDS;
const isLoop = (name: string): name is LoopName => name in LOOPS;

/** Where the recordings of each are. Undefined for a file that belongs to nothing. */
export function sortFiles(files: Record<string, string>) {
  const sounds = new Map<SoundName, string[]>();
  const loops = new Map<LoopName, string>();
  for (const [path, url] of Object.entries(files)) {
    const name = path.replace(/^.*\/|\.mp3$/g, "");
    const sound = name.replace(/-\d+$/, "");
    if (isLoop(name)) loops.set(name, url);
    else if (isSound(sound)) sounds.set(sound, [...(sounds.get(sound) ?? []), url]);
    else throw new Error(`${path} is not in the catalogue`);
  }
  return { sounds, loops };
}

export const FILES = sortFiles(
  import.meta.glob<string>("./sounds/*.mp3", { query: "?url", import: "default", eager: true }),
);
