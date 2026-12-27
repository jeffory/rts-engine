import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { FILES, LOOPS, SOUNDS, type SoundName, sortFiles } from "./catalogue.ts";

const FOLDER = new URL("./sounds/", import.meta.url);
const MOST_BYTES = 2.5 * 1024 * 1024;

interface Sources {
  takes: Record<string, { model: string; prompt: string }>;
  sounds: Record<string, { take: string; seconds: number }>;
  loops: Record<string, { take: string; seconds: number }>;
}
const sources: Sources = JSON.parse(readFileSync(new URL("sources.json", FOLDER), "utf8"));
const files = readdirSync(FOLDER).filter((name) => name.endsWith(".mp3"));

describe("the recordings", () => {
  test("there is at least one of everything, and more of what is heard often", () => {
    const missing = Object.keys(SOUNDS).filter((name) => !FILES.sounds.has(name as SoundName));
    expect(missing).toEqual([]);
    expect([...FILES.loops.keys()].sort()).toEqual(Object.keys(LOOPS).sort());
    for (const often of ["rifle", "machine-gun", "impact", "dig", "hammer"] as const) {
      expect(FILES.sounds.get(often)?.length, often).toBeGreaterThanOrEqual(4);
    }
  });

  test("together they are small enough to load beside the battle", () => {
    const bytes = files.map((name) => statSync(new URL(name, FOLDER)).size);
    expect(bytes.reduce((sum, size) => sum + size, 0)).toBeLessThan(MOST_BYTES);
  });

  test("for each it is written down which model made it, and from which words", () => {
    const cuts = { ...sources.sounds, ...sources.loops };
    expect(files.map((name) => name.replace(".mp3", "")).sort()).toEqual(Object.keys(cuts).sort());
    for (const { take } of Object.values(cuts)) {
      expect(sources.takes[take]?.model, take).toBeTruthy();
      expect(sources.takes[take]?.prompt, take).toBeTruthy();
    }
  });

  test("one stroke of a saw is over before the next one", () => {
    const cuts = Object.entries(sources.sounds).filter(([name]) => /^saw-/.test(name));
    const slowest = 1 - SOUNDS.saw.pitch;
    expect(cuts.length).toBeGreaterThan(1);
    for (const [name, { seconds }] of cuts) {
      expect(seconds / slowest, name).toBeLessThan(SOUNDS.saw.gap);
    }
  });

  test("loops are as long as they were cut", () => {
    for (const [name, { seconds }] of Object.entries(LOOPS)) {
      expect(sources.loops[name]?.seconds, name).toBe(seconds);
    }
  });

  test("a file that belongs to nothing is a mistake", () => {
    expect(() => sortFiles({ "./sounds/trumpet-1.mp3": "/trumpet" })).toThrow("trumpet-1");
  });
});
