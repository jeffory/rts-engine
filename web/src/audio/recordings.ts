/** Fetches the recordings and takes them apart, a few at a time in the background. */

import { FILES, type LoopName, type SoundName } from "./catalogue.ts";
import type { Recording } from "./speaker.ts";

/** How many are on their way at once. */
const AT_ONCE = 4;
/** What they are decoded to. Most sound cards run at this rate. */
const RATE = 48_000;
/** Quieter than this, compared with the loudest moment, is silence. */
const SILENCE = 0.02;

export class Recordings {
  readonly sounds = new Map<SoundName, Recording[]>();
  /** How long each is, for the mixer. */
  readonly seconds = new Map<SoundName, number[]>();
  readonly loops = new Map<LoopName, AudioBuffer>();
  /** Files that could not be read. The game goes on without them. */
  readonly missing: string[] = [];
  /** How many are still to come. */
  loading = 0;

  /** `arrived` is told of every loop. */
  async load(arrived: (name: LoopName, buffer: AudioBuffer) => void): Promise<void> {
    const jobs: (() => Promise<void>)[] = [];
    for (const [name, urls] of FILES.sounds) {
      const [recordings, seconds]: [Recording[], number[]] = [[], []];
      this.sounds.set(name, recordings);
      this.seconds.set(name, seconds);
      for (const url of urls) {
        jobs.push(async () => {
          const buffer = await this.#read(url);
          if (!buffer) return;
          const from = beginning(buffer.getChannelData(0)) / buffer.sampleRate;
          recordings.push({ buffer, from });
          seconds.push(buffer.duration - from);
        });
      }
    }
    for (const [name, url] of FILES.loops) {
      jobs.push(async () => {
        const buffer = await this.#read(url);
        if (!buffer) return;
        this.loops.set(name, buffer);
        arrived(name, buffer);
      });
    }
    this.loading = jobs.length;
    const work = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        await job();
        this.loading--;
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
  }

  async #read(url: string): Promise<AudioBuffer | undefined> {
    try {
      const answer = await fetch(url, { priority: "low" });
      if (!answer.ok) throw new Error(answer.statusText);
      // An offline context decodes before the player has touched the page.
      const decoder = new OfflineAudioContext(1, 1, RATE);
      return await decoder.decodeAudioData(await answer.arrayBuffer());
    } catch {
      this.missing.push(url);
      return undefined;
    }
  }
}

/** The first sample that can be heard. Some decoders put silence before an MP3. */
export function beginning(samples: Float32Array): number {
  let most = 0;
  for (const sample of samples) most = Math.max(most, Math.abs(sample));
  const first = samples.findIndex((sample) => Math.abs(sample) > most * SILENCE);
  return Math.max(0, first);
}
