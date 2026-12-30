/** The battles that the start screen offers, and what can be said about them beforehand. */

import { SIDES, scenarioText } from "../content.ts";
import { partsOf } from "../match/between.ts";
import type { CameraPose } from "../render/camera.ts";
import { label } from "../words.ts";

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
  /** It is about whoever plays, and says nothing to somebody who only watches. */
  yours?: true;
}

export interface Offer {
  /** Of its scenario, as in `scenarioText`. */
  file: string;
  name: string;
  /** The sides, if there are other offers of the same name with others. */
  own?: string;
  against?: string;
  /** Where the camera waits on the start screen, and where the battle begins. */
  waits: Pose;
  begins: Pose;
  tags: readonly Tag[];
}

/** The field is the same for all sides, and the player is always in the south. */
const SKIRMISH = {
  name: "Skirmish",
  waits: { x: 128, z: 214, distance: 62, heading: -14, pitch: 11 },
  begins: { x: 128, z: 222, distance: 80, heading: 0 },
};
/** Where the camera begins if the computer plays both sides. */
export const WATCHED_FROM = { x: 128, z: 128, distance: 120, heading: 0 };
const CROSSING: Tag = {
  x: 128,
  z: 128,
  up: 3,
  name: "The crossing",
  more: "whoever holds it earns more",
};

/** Two of the matches had a file before all others were made from one of them. */
const FILES: Readonly<Record<string, string>> = {
  "regulars,swarm": "match-swarm",
  "swarm,regulars": "match-regulars",
};
/** Whoever can be chosen, those that came first in front. */
const ALL: readonly string[] = ["regulars", "swarm", "guild"];

/** The computer's guild is overrun by packs that come one by one. */
const NOT_YET: readonly string[] = ["swarm,guild"];

/**
 * Everybody against everybody else. Nobody fights their own side, as only the
 * colour would tell the two apart.
 */
const MATCHES: readonly Offer[] = ALL.flatMap((own) =>
  ALL.filter((other) => other !== own && !NOT_YET.includes(`${own},${other}`)).map((against) => {
    const sides = `${own},${against}`;
    const main = label(SIDES[own]?.main ?? "", 1).toLowerCase();
    const base = { name: `Your ${main}`, more: "if it falls, you have lost" };
    const tags: Tag[] = [{ x: 128, z: 230, up: 1, ...base, yours: true }, CROSSING];
    return { ...SKIRMISH, file: FILES[sides] ?? `match-swarm:${sides}`, own, against, tags };
  }),
);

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
  ...MATCHES,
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

/**
 * What is offered instead if the player wants another side, or another one against
 * them. Whoever takes the side of the other gives them their own.
 */
export function change(
  offers: readonly Offer[],
  { own, against }: Offer,
  want: { own?: string; against?: string },
): Offer | undefined {
  const next = { own, against, ...want };
  if (next.own === next.against) {
    if (want.own) next.against = own;
    else next.own = against;
  }
  const same = offers.filter((offer) => offer.own === next.own);
  return same.find((offer) => offer.against === next.against) ?? same[0];
}

/** Whom the player can choose against them, those included for whom they change sides. */
export function opponents(offers: readonly Offer[], now: Offer): string[] {
  const all = [...new Set(offers.flatMap(({ own }) => own ?? []))];
  return all.filter((against) => change(offers, now, { against })?.against === against);
}

const TICKS_PER_SECOND = 20;

/** What is worth knowing before it. */
export interface Brief {
  about: string;
  facts: string;
}

/** The same for a match that is only watched, whoever fights in it. */
export const WATCHED: Brief = {
  about:
    "The computer plays both sides, and you see everything. Each side still only knows what it has seen itself.",
  facts: "Nobody takes orders from you. How fast it goes can be set in the corner",
};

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
  const { file: name } = partsOf(file);
  const words = name.replaceAll("-", " ");
  return (
    BATTLES.find((battle) => battle.file === name)?.name ??
    words.charAt(0).toUpperCase() + words.slice(1)
  );
}
