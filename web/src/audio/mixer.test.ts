import { describe, expect, test } from "vitest";
import { SOUNDS, type SoundName } from "./catalogue.ts";
import { type Heard, Mixer, type Play } from "./mixer.ts";

const NEAR: Heard = { gain: 1, pan: 0, cutoff: 20_000 };
const FAR: Heard = { gain: 0.2, pan: 0, cutoff: 3_000 };

/** The same numbers in the same order every time. */
function dice(seed = 7): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

/** Everything lasts a second and there are four of each. */
function mixer(voices = 32, random = dice()): Mixer {
  const seconds = new Map<SoundName, number[]>();
  for (const name of Object.keys(SOUNDS) as SoundName[]) seconds.set(name, [1, 1, 1, 1]);
  return new Mixer(voices, seconds, random);
}

/** Offers one after another, far enough apart not to be taken for one. */
function offerMany(to: Mixer, sound: SoundName, count: number, heard = NEAR): Play[] {
  const plays: Play[] = [];
  const apart = SOUNDS[sound].gap + 0.001;
  for (let i = 0; i < count; i++) {
    const play = to.offer(sound, heard, i * 0.001, i * apart);
    if (play) plays.push({ ...play });
  }
  return plays;
}

describe("Mixer", () => {
  test("plays what it is offered, from the side it comes from", () => {
    const play = mixer().offer("rifle", { gain: 0.5, pan: -0.4, cutoff: 9_000 }, 10, 0.02);
    expect(play).toMatchObject({ sound: "rifle", pan: -0.4, cutoff: 9_000, at: 10.02 });
    expect(play?.gain).toBeGreaterThan(0);
    expect(play?.gain).toBeLessThan(0.5 * SOUNDS.rifle.level * 1.2);
  });

  test("never the same recording twice in a row", () => {
    const to = mixer();
    let last = -1;
    for (let i = 0; i < 200; i++) {
      const play = to.offer("rifle", NEAR, i, 0);
      expect(play?.variant).not.toBe(last);
      last = play?.variant ?? -1;
    }
  });

  test("two of the same recording never sound quite the same", () => {
    const to = mixer();
    const plays = Array.from({ length: 40 }, (_, i) => ({ ...to.offer("rifle", NEAR, i, 0) }));
    expect(new Set(plays.map(({ rate }) => rate)).size).toBeGreaterThan(30);
    expect(new Set(plays.map(({ gain }) => gain)).size).toBeGreaterThan(30);
    for (const { rate = 0 } of plays) expect(Math.abs(rate - 1)).toBeLessThan(0.12);
  });

  test("a type has only so many voices, however many fire", () => {
    const to = mixer();
    offerMany(to, "rifle", 60);
    const rifles = to.playing(0.05).filter(({ sound }) => sound === "rifle");
    expect(rifles.length).toBe(SOUNDS.rifle.most);
  });

  test("there is an end to the voices of everything together", () => {
    const to = mixer(6);
    for (const sound of ["rifle", "machine-gun", "impact", "dig", "fall"] as const) {
      offerMany(to, sound, 4);
    }
    expect(to.playing(0.02).length).toBeLessThanOrEqual(6);
  });

  test("the near one takes the place of a distant one, and not the other way round", () => {
    const to = mixer();
    offerMany(to, "rifle", SOUNDS.rifle.most, FAR);
    expect(to.offer("rifle", NEAR, 0.02, 0.5)).toBeDefined();
    const other = mixer();
    offerMany(other, "rifle", SOUNDS.rifle.most, NEAR);
    expect(other.offer("rifle", FAR, 0.02, 0.5)).toBeUndefined();
  });

  test("an explosion gets through when rifles have taken every voice", () => {
    const to = mixer(4);
    offerMany(to, "rifle", 4);
    expect(to.offer("explosion", { ...NEAR, gain: 0.5 }, 0.01, 0)).toBeDefined();
    // And they do not push it out again.
    offerMany(to, "rifle", 30);
    expect(to.playing(0.02).map(({ sound }) => sound)).toContain("explosion");
  });

  test("the more there are of a type, the less each adds", () => {
    const [first, ...others] = offerMany(mixer(), "rifle", 8);
    expect(others.at(-1)?.gain).toBeLessThan((first?.gain ?? 0) * 0.8);
  });

  test("two of a type at the very same moment are one", () => {
    const to = mixer();
    expect(to.offer("explosion", NEAR, 1, 0)).toBeDefined();
    expect(to.offer("explosion", NEAR, 1, 0.001)).toBeUndefined();
    expect(to.offer("explosion", NEAR, 1, 0.2)).toBeDefined();
  });

  test("a voice is free again once its sound is over", () => {
    const to = mixer();
    offerMany(to, "rifle", 60);
    expect(to.playing(5)).toEqual([]);
    expect(to.offer("rifle", FAR, 5, 0)).toBeDefined();
  });

  test("nothing is played that nobody would hear, or that has not loaded", () => {
    expect(mixer().offer("rifle", { ...NEAR, gain: 0.001 }, 0, 0)).toBeUndefined();
    expect(new Mixer(8, new Map(), dice()).offer("rifle", NEAR, 0, 0)).toBeUndefined();
  });

  test("offering allocates nothing: the answer is the same object every time", () => {
    const to = mixer();
    expect(to.offer("rifle", NEAR, 0, 0)).toBe(to.offer("dig", NEAR, 1, 0));
  });
});
