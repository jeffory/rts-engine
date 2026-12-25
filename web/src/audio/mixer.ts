/**
 * Decides what is heard. There are only so many voices, and whatever is
 * nearest and matters most gets them. Knows nothing about Web Audio.
 */

import { SOUNDS, type SoundName } from "./catalogue.ts";

/** How something is heard, as `Ear` tells it. */
export interface Heard {
  gain: number;
  pan: number;
  cutoff: number;
}

export interface Play extends Heard {
  /** Which voice says it. Whatever that one is saying now has to stop. */
  voice: number;
  sound: SoundName;
  /** Which recording. */
  variant: number;
  rate: number;
  /** When, on the clock that `offer` was given. */
  at: number;
}

interface Voice {
  sound: SoundName | undefined;
  gain: number;
  pan: number;
  from: number;
  until: number;
  worth: number;
}

/** Below this nobody would notice. */
const QUIET = 0.008;
/** Something new has to be worth this much more than what it replaces. */
const BETTER = 1.1;
/** How fast each further one of a type adds less. */
const CROWD = 0.25;
/** One is up to this much louder or quieter than the next, as a share. */
const LEVEL = 0.14;

export class Mixer {
  readonly #voices: Voice[];
  readonly #seconds: ReadonlyMap<SoundName, readonly number[]>;
  readonly #random: () => number;
  readonly #last = new Map<SoundName, { variant: number; at: number }>();
  readonly #play: Play = {
    voice: 0,
    sound: "rifle",
    variant: 0,
    gain: 0,
    pan: 0,
    cutoff: 0,
    rate: 1,
    at: 0,
  };

  /** `seconds` has how long each recording is. It may fill up later. */
  constructor(
    voices: number,
    seconds: ReadonlyMap<SoundName, readonly number[]>,
    random = Math.random,
  ) {
    this.#seconds = seconds;
    this.#random = random;
    this.#voices = Array.from({ length: voices }, () => ({
      sound: undefined,
      gain: 0,
      pan: 0,
      from: 0,
      until: 0,
      worth: 0,
    }));
  }

  /**
   * Says how to play it, or nothing if other things matter more. The answer is
   * the same object every time: read it before the next call.
   */
  offer(sound: SoundName, heard: Heard, now: number, delay: number, level = 1): Play | undefined {
    const kind = SOUNDS[sound];
    const recordings = this.#seconds.get(sound);
    const loud = kind.level * level * heard.gain;
    if (!recordings || recordings.length === 0 || loud < QUIET) return undefined;
    const at = now + delay;
    const last = this.#last.get(sound);
    if (last && Math.abs(at - last.at) < kind.gap) return undefined;

    const worth = kind.weight * loud;
    const voice = this.#voiceFor(sound, worth, now);
    if (voice < 0) return undefined;

    const variant = this.#another(recordings.length, last?.variant);
    if (last) [last.variant, last.at] = [variant, at];
    else this.#last.set(sound, { variant, at });
    const play = this.#play;
    play.voice = voice;
    play.sound = sound;
    play.variant = variant;
    play.gain =
      (loud * (1 + LEVEL * (this.#random() - 1))) / Math.sqrt(1 + CROWD * this.#count(sound, now));
    play.pan = heard.pan;
    play.cutoff = heard.cutoff;
    play.rate = 1 + kind.pitch * (2 * this.#random() - 1);
    play.at = at;

    const taken = this.#voices[voice];
    if (taken) {
      [taken.sound, taken.gain, taken.pan] = [sound, play.gain, play.pan];
      [taken.from, taken.until] = [at, at + (recordings[variant] ?? 0) / play.rate];
      taken.worth = worth;
    }
    return play;
  }

  /** What can be heard, for tests and the console. */
  playing(now: number): { sound: SoundName; gain: number; pan: number }[] {
    return this.#voices.flatMap(({ sound, until, gain, pan }) =>
      sound && until > now ? [{ sound, gain, pan }] : [],
    );
  }

  /** Forgets everything that was playing. */
  clear(): void {
    for (const voice of this.#voices) [voice.sound, voice.until] = [undefined, 0];
  }

  #count(sound: SoundName, now: number): number {
    let count = 0;
    for (const voice of this.#voices) if (voice.sound === sound && voice.until > now) count++;
    return count;
  }

  /** The voice to use, or -1. */
  #voiceFor(sound: SoundName, worth: number, now: number): number {
    let [free, count] = [-1, 0];
    let [least, leastWorth] = [-1, Number.POSITIVE_INFINITY];
    let [alike, alikeWorth] = [-1, Number.POSITIVE_INFINITY];
    for (let i = 0; i < this.#voices.length; i++) {
      const voice = this.#voices[i];
      if (!voice || voice.until <= now) {
        free = i;
        continue;
      }
      // The end of a sound is worth less than its beginning.
      const left = Math.min(1, (voice.until - now) / (voice.until - voice.from));
      const still = voice.worth * left;
      if (still < leastWorth) [least, leastWorth] = [i, still];
      if (voice.sound !== sound) continue;
      count++;
      if (still < alikeWorth) [alike, alikeWorth] = [i, still];
    }
    if (count >= SOUNDS[sound].most) return worth > alikeWorth * BETTER ? alike : -1;
    if (free >= 0) return free;
    return worth > leastWorth * BETTER ? least : -1;
  }

  /** Any recording but the last one. */
  #another(count: number, last: number | undefined): number {
    if (last === undefined || count === 1) return Math.floor(this.#random() * count);
    const pick = Math.floor(this.#random() * (count - 1));
    return pick >= last ? pick + 1 : pick;
  }
}
