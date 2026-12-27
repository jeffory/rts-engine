/** The battles that the start screen offers, and what can be said about them beforehand. */

import { scenarioText } from "../content.ts";
import type { CameraPose } from "../render/camera.ts";

/** The wheel would make it steeper than this when nothing is said about it. */
export type Pose = Omit<CameraPose, "pitch"> & { pitch?: number };

/** A name that stands on the field itself. */
export interface Tag {
  x: number;
  z: number;
  /** Metres above the ground. */
  up: number;
  name: string;
  more: string;
}

export interface Offer {
  /** Of its file in `scenarios/`. */
  file: string;
  name: string;
  /** The side that one plays, if another offer of the same name has the other one. */
  as?: string;
  /** Where the camera waits on the start screen, and where the battle begins. */
  waits: Pose;
  begins: Pose;
  tags: readonly Tag[];
}

/** The field is the same for both sides, and the player is always in the south. */
const SKIRMISH = {
  name: "Skirmish",
  waits: { x: 128, z: 214, distance: 62, heading: -14, pitch: 11 },
  begins: { x: 128, z: 222, distance: 80, heading: 0 },
};
const CROSSING: Tag = {
  x: 128,
  z: 128,
  up: 3,
  name: "The crossing",
  more: "whoever holds it earns more",
};

export const BATTLES: readonly [Offer, ...Offer[]] = [
  {
    file: "hold-the-gap",
    name: "Hold the gap",
    waits: { x: 119, z: 121, distance: 50, heading: -9, pitch: 9.5 },
    begins: { x: 128, z: 134, distance: 74, heading: 0 },
    tags: [
      { x: 128, z: 134, up: 7, name: "The post", more: "yours, for now" },
      { x: 129, z: 98, up: 0, name: "The gap", more: "they come through here" },
    ],
  },
  {
    file: "take-the-gap",
    name: "Take the gap",
    waits: { x: 126, z: 158, distance: 60, heading: 8, pitch: 9 },
    begins: { x: 128, z: 178, distance: 74, heading: 0 },
    tags: [{ x: 133.5, z: 106, up: 6, name: "The post", more: "theirs, and a gun guards it" }],
  },
  {
    ...SKIRMISH,
    file: "match-swarm",
    as: "Regulars",
    tags: [
      { x: 128, z: 230, up: 1, name: "Your base", more: "if it falls, you have lost" },
      CROSSING,
    ],
  },
  {
    ...SKIRMISH,
    file: "match-regulars",
    as: "Swarm",
    tags: [
      { x: 128, z: 230, up: 0, name: "Your hive", more: "if it falls, you have lost" },
      CROSSING,
    ],
  },
  {
    file: "sandbox",
    name: "Sandbox",
    waits: { x: 124, z: 160, distance: 58, heading: 52, pitch: 12 },
    begins: { x: 128, z: 160, distance: 74, heading: 0 },
    tags: [],
  },
];

/** The same by name, as the start screen lists them. */
export const NAMES: readonly (readonly Offer[])[] = [
  ...new Set(BATTLES.map(({ name }) => name)),
].map((name) => BATTLES.filter((battle) => battle.name === name));

const TICKS_PER_SECOND = 20;

/** What is worth knowing before it. */
export interface Brief {
  about: string;
  facts: string;
}

interface Scenario {
  briefing?: string;
  units: { player: number }[];
  waves?: { tick: number }[];
  skirmish?: { points: unknown[] };
}

/** From the scenario itself, so that it is never wrong. */
export async function briefOn({ file }: Offer): Promise<Brief> {
  const scenario = JSON.parse(await scenarioText(file)) as Scenario;
  const { briefing: about = "", units, waves = [], skirmish } = scenario;
  if (skirmish) {
    const facts = `${skirmish.points.length} points to take, against the computer. About a quarter of an hour`;
    return { about, facts };
  }
  const [first, last] = [waves[0], waves.at(-1)];
  if (!first || !last) {
    const own = units.filter(({ player }) => player === 0);
    return { about, facts: `${own.length} units on your side` };
  }
  const minutes = Math.round(last.tick / TICKS_PER_SECOND / 60);
  const seconds = first.tick / TICKS_PER_SECOND;
  const facts = `${waves.length} waves in ${minutes} minutes. The first comes after ${seconds} seconds`;
  return { about, facts };
}

/** What a battle is called, also if it is not offered. */
export function called(file: string): string {
  const words = file.replaceAll("-", " ");
  return (
    BATTLES.find((battle) => battle.file === file)?.name ??
    words.charAt(0).toUpperCase() + words.slice(1)
  );
}
