/** Draws every soldier and vehicle, one instanced mesh per kind of model. */

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Frame } from "../sim/interpolator.ts";
import type { UnitKind, WeaponKind } from "../sim/module.ts";
import {
  type BattleEvent,
  Gun,
  gunIn,
  isInside,
  isWorking,
  kindIn,
  ownerIn,
  ownKindIn,
  weaponIn,
} from "../sim/snapshot.ts";
import type { TerrainField } from "../terrain/field.ts";
import { AircraftFigures } from "./aircraft/figures.ts";
import { boneNamed as boneOfFlier, FLIERS } from "./aircraft/rig.ts";
import { FLIES_M, flightOf, flownOver, isHigh, SOARS_M } from "./aloft.ts";
import { AtHand, CLOSE_M, type Walls } from "./at-hand.ts";
import { RAISES_M, SWELLS_M } from "./beast/beast.ts";
import { BeastFigures } from "./beast/figures.ts";
import type { BEASTS } from "./beast/rig.ts";
import { BreakerFigures } from "./breaker/figures.ts";
import { CarrierFigures } from "./carrier/figures.ts";
import { CreatureFigures } from "./creature/figures.ts";
import { DelverFigures } from "./delver/figures.ts";
import { DroneFigures } from "./drone/figures.ts";
import { emerging } from "./emerging.ts";
import type { Actor, Around, Figures, Ledge, Scoop, Situation, Standing } from "./figures.ts";
import { FiringSteps } from "./firing-steps.ts";
import { GunDroneFigures } from "./gun-drone/figures.ts";
import { SHOOTS_M } from "./gun-drone/gun-drone.ts";
import { boneOf as boneOfGunDrone } from "./gun-drone/rig.ts";
import type { Indoors } from "./indoors.ts";
import { prepareInstances, uploadInstances } from "./instances.ts";
import type { Ledges } from "./ledges.ts";
import { Passages } from "./passages.ts";
import type { Mouth } from "./passing.ts";
import { place } from "./place.ts";
import { DECK, mountOf } from "./riding.ts";
import type { SeenGround } from "./seen-ground.ts";
import { Settler, type Site, siteFor } from "./settler.ts";
import { level, situation } from "./situation.ts";
import { SlingerFigures } from "./slinger/figures.ts";
import { REACH_M } from "./slinger/slinger.ts";
import { SoldierFigures } from "./soldier/figures.ts";
import type { Kit } from "./soldier/kit.ts";
import { spentIn } from "./spent.ts";
import { lie, type Rest, type Ride, settle, type Tracks } from "./tracks.ts";
import { during, type Fall, fallFrom } from "./trench-fall.ts";
import { type Place, TrenchPlaces, type WhereDrawn } from "./trench-places.ts";
import type { Paint, Plate } from "./unit-material.ts";
import { SETTLED_M, VehicleFigures } from "./vehicle/figures.ts";
import { joined, MACHINES } from "./vehicle/machines.ts";
import { boneNamed, type Rig } from "./vehicle/rig.ts";
import { WalkerFigures } from "./walker/figures.ts";
import { boneOf as boneOfWalker } from "./walker/rig.ts";

const MAX_PER_MODEL = 1024;
export const TEAM_COLOURS = [0x3f8ba6, 0xb8402a] as const;

type Body = keyof typeof JOINTED;

interface Look extends Paint {
  /** File name in `src/models`. */
  model: string;
  /** The joints it has. */
  body: Body;
  /** For vehicles, half the distance between the points it rests on. */
  footing: number;
  /** What it lies on instead, if it has any. */
  tracks?: Tracks;
  /** What they wear of what belongs to the model. */
  kit?: Kit;
  /** Has no use for the ledge in a trench. */
  staysDown?: boolean;
  /** Lies there like any creature, although it is drawn in one piece like a machine. */
  isFlesh?: boolean;
}

const JOINTED = {
  soldier: SoldierFigures,
  creature: CreatureFigures,
  breaker: BreakerFigures,
  carrier: CarrierFigures,
  delver: DelverFigures,
  slinger: SlingerFigures,
  beast: BeastFigures,
  vehicle: VehicleFigures,
  drone: DroneFigures,
  gunDrone: GunDroneFigures,
  walker: WalkerFigures,
  aircraft: AircraftFigures,
};
/** How deep each has to sink into the ground until nothing of it is left, in metres. */
const SINKS_M = {
  soldier: 0.6,
  creature: 0.6,
  breaker: 2.8,
  carrier: 2.6,
  delver: 1.6,
  slinger: 1.6,
  beast: 1.3,
  vehicle: 2.6,
  drone: 1.3,
  gunDrone: 0.9,
  walker: 3,
  aircraft: 2.6,
};
/** Machines whose wrecks stay for as long as the simulation has them. */
const WRECKS = new Set<Body>(["vehicle", "walker"]);
/** What is black once it is dead. */
const BURNS = new Set<Body>([...WRECKS, "drone", "gunDrone", "aircraft"]);
const isWreck = ({ body, isFlesh }: Look): boolean => WRECKS.has(body) && !isFlesh;
const burns = ({ body, isFlesh }: Look): boolean => BURNS.has(body) && !isFlesh;
/** What is this heavy or stands on so many feet falls where it is, and does not turn. */
const FALLS_STRAIGHT = new Set<Body>([
  "breaker",
  "carrier",
  "delver",
  "slinger",
  "beast",
  "vehicle",
  "drone",
  "gunDrone",
  "walker",
  "aircraft",
]);

/**
 * A broad stripe over the helmet and both shoulders are in the colour of their side.
 * What is further back than `to` is on their backs. The front of the helmet has
 * paint from `brow` on, and the shoulders from `cap`.
 */
const soldier = (model: string, kit?: Kit, { to = 1, brow = 1.98, cap = 1.69 } = {}): Look => ({
  ...{ model, body: "soldier", footing: 0, brightness: 1.6, paintFrom: 9, paintWidth: 0 },
  plates: [
    { across: [0, 0.08], along: [-1, to], above: brow, sides: true },
    { across: [0, 0.08], along: [0, to], above: 1.9, sides: true },
    { across: [0.25, 0.5], along: [-1, to], above: cap, sides: true },
  ],
  ...(kit && { kit }),
});
const RIFLEMAN = soldier("rifleman", "squad");
/** People of the guild. A few plates of what they wear are in the colour of their side. */
const miner = (model: string, plates: readonly Plate[]): Look => {
  const paint = { paintFrom: 9, paintWidth: 0, brightness: 1.3, plates };
  return { model, body: "soldier", footing: 0, ...paint };
};
/** A machine in parts. A few plates are in the colour of its side. */
const machine = (
  model: keyof typeof MACHINES,
  plates: readonly Plate[],
  footing: number,
  tracks?: Tracks,
): Look => {
  const paint = { paintFrom: 9, paintWidth: 0, brightness: 1.15, plates };
  return { model, body: "vehicle", footing, ...paint, ...(tracks && { tracks }) };
};
/** A creature on four legs. Nobody paints these. */
const beast = (model: keyof typeof BEASTS): Look => ({
  ...{ model, body: "beast", footing: 0, paintFrom: 9, paintWidth: 0, brightness: 1.15 },
});
const flying = (model: string, plates: readonly Plate[] = [], isFlesh?: true): Look => {
  const paint = { paintFrom: 9, paintWidth: 0, brightness: 1.15, plates };
  return { model, body: "aircraft", footing: 0, ...paint, ...(isFlesh && { isFlesh }) };
};
/** The outer half of the ring of a gun drone, below its guns. */
const OUTER_RING = { above: -0.07, below: 0.13, sides: true, out: [0.667, 0.8] } as const;
/** Those who carry one of these look the part, whatever squad they are in. */
const CARRIERS: Record<string, Look> = {
  machine_gun: soldier("minigunner", "squad"),
  mortar: { ...soldier("mortar", undefined, { to: 0.16 }), staysDown: true },
  launcher: soldier("launcher", "launcher"),
};
/** Everyone else, by kind of unit. */
const LOOKS: Record<string, Look> = {
  engineer_squad: soldier("engineer", "planks", { to: 0.23, brow: 1.9, cap: 1.64 }),
  rifle_squad: RIFLEMAN,
  machine_gun_squad: RIFLEMAN,
  missile_team: soldier("rifleman", "rockets"),
  mortar_squad: RIFLEMAN,
  carver_pack: {
    model: "creature",
    body: "creature",
    footing: 0,
    // Nobody paints these.
    paintFrom: 9,
    paintWidth: 0,
    brightness: 1,
    // From above, the hood looks much the same at both ends.
    snout: { above: 1.28, from: 0.25, to: 0.68 },
  },
  brood_carrier: {
    model: "brood_carrier",
    body: "carrier",
    footing: 0,
    paintFrom: 9,
    paintWidth: 0,
    brightness: 1,
  },
  delver: {
    model: "delver",
    body: "delver",
    footing: 0,
    paintFrom: 9,
    paintWidth: 0,
    brightness: 1,
  },
  breaker: {
    model: "breaker",
    body: "breaker",
    footing: 0,
    paintFrom: 9,
    paintWidth: 0,
    brightness: 1,
  },
  slinger: {
    model: "slinger",
    body: "slinger",
    footing: 0,
    paintFrom: 9,
    paintWidth: 0,
    brightness: 1.15,
  },
  latcher_pack: beast("latcher"),
  burster: beast("burster"),
  // The roof of its house, and the one behind that.
  excavator: machine(
    "excavator",
    [
      { across: [0, 1.6], along: [-1.5, 1.4], above: 6.85, below: 7.1 },
      { across: [0, 1.9], along: [2.6, 4.1], above: 5.5, below: 6 },
    ],
    3.4,
    { length: 7.6, apart: 4.8 },
  ),
  // The roof of its house without the motor.
  rod_gun: machine("rod_gun", [{ across: [0, 0.8], along: [-1, 0.35], above: 2.1 }], 1.6, {
    length: 4.2,
    apart: 2.3,
  }),
  // The front and the roof of its turret, and a stripe along both sides.
  flak_car: machine(
    "flak_car",
    [
      { across: [0, 0.25], along: [-0.9, -0.25], above: 2.12, below: 2.84, sides: true },
      { across: [0, 0.4], along: [-0.1, 0.4], above: 2.75, below: 2.95 },
      { across: [0.85, 1.3], along: [-1.9, 1.3], above: 1.62, below: 1.85, sides: true },
    ],
    1.3,
  ),
  // A band across both wings, and its tail.
  gunship: flying("gunship", [
    { across: [0.7, 1.64], along: [0, 0.7], above: 1.05, below: 1.6, sides: true },
    { across: [0, 1.3], along: [3.05, 4.4], above: 1.6, sides: true },
  ]),
  quillback: beast("quillback"),
  flock: flying("flock", [], true),
  // The roof of the cab, and the box at the back.
  scrap_thrower: machine(
    "scrap_thrower",
    [
      { across: [0.75, 1.5], along: [-1.8, -0.7], above: 2.45, below: 2.75 },
      { across: [0, 1.3], along: [1.7, 2.6], above: 1.9, below: 2.8, sides: true },
    ],
    1.6,
    { length: 3.6, apart: 2.5 },
  ),
  // Two bands around its hull.
  lifter: flying("lifter", [
    { across: [0, 0.9], along: [-3, -2.35], above: 1.5, sides: true },
    { across: [0, 0.9], along: [0.55, 1.2], above: 1.5, sides: true },
  ]),
  // It goes along with a gun and carries the ammunition. Its lid is painted.
  ammo_drone: {
    model: "ammo_drone",
    body: "drone",
    footing: 0,
    paintFrom: 0.88,
    paintWidth: 0.45,
    brightness: 1.5,
    staysDown: true,
  },
  // Of both, the roof of the turret is painted, and not the gun.
  light_vehicle: {
    model: "light_vehicle",
    body: "vehicle",
    footing: 1.2,
    paintFrom: 2.5,
    paintWidth: 0.7,
    brightness: 1.1,
  },
  heavy_vehicle: {
    model: "heavy_vehicle",
    body: "vehicle",
    footing: 2,
    tracks: { length: 5.2, apart: 2.1 },
    paintFrom: 2.3,
    paintWidth: 0.9,
    brightness: 1.1,
  },
  // The boxes over the shoulders.
  hand_squad: miner("hand", [
    { across: [0.17, 0.44], along: [-0.4, 0.3], above: 1.84, sides: true },
  ]),
  // What he has on his back, and the upper edge of his shield.
  driller_team: miner("driller", [
    { across: [0, 0.2], along: [0.16, 0.5], above: 1.2, below: 1.8, sides: true },
    { across: [0, 0.7], along: [-1.8, -1.6], above: 1.5, below: 1.7, sides: true },
  ]),
  // The bottle, and the plates on the shoulders.
  rigger_team: miner("rigger", [
    { across: [0, 0.15], along: [0.1, 0.5], above: 1.05, below: 1.9, sides: true },
    { across: [0.27, 0.46], along: [-0.15, 0.2], above: 1.66, below: 1.9, sides: true },
  ]),
  charge_thrower: machine(
    "charge_thrower",
    [{ across: [0, 0.46], along: [0.22, 0.95], above: 1.15 }],
    1,
    { length: 1.8, apart: 1.6 },
  ),
  hauler: machine(
    "hauler",
    [
      { across: [0, 0.62], along: [-2.35, -1.45], above: 1.5, below: 2.2 },
      { across: [0, 0.6], along: [-0.35, 0.6], above: 2.9 },
    ],
    1.9,
  ),
  walker: {
    model: "walker",
    body: "walker",
    footing: 0,
    tracks: { length: 4.4, apart: 3.8 },
    paintFrom: 9,
    paintWidth: 0,
    brightness: 1.15,
    plates: [
      // The roof of the cab without the gun, and the upper sides of all four thighs.
      { across: [0, 0.85], along: [-0.75, 1.2], above: 3.3, below: 3.74 },
      { across: [1, 1.55], along: [-1.6, -0.95], above: 1.6, below: 2.45 },
      { across: [1, 1.55], along: [0.95, 1.6], above: 1.6, below: 2.45 },
    ],
  },
  roadheader: machine(
    "roadheader",
    [
      { across: [0.9, 1.4], along: [-0.9, 0.8], above: 1.7, below: 2.2 },
      // On the house of the gun, and not on its barrel.
      { across: [0.7, 1.5], along: [-0.3, 0.8], above: 2.6 },
      { across: [0, 0.75], along: [1.4, 2.9], above: 2.2 },
    ],
    2,
    { length: 4.8, apart: 2.4 },
  ),
  gun_drone: {
    model: "gun_drone",
    body: "gunDrone",
    footing: 0,
    paintFrom: 9,
    paintWidth: 0,
    brightness: 1.15,
    // The sun is low, and would hardly shine through the ring.
    shadowTall: 0.3,
    // Not the nose, where that goes through the ring.
    plates: [
      { across: [0, 0.8], along: [0, 0.8], ...OUTER_RING },
      { across: [0.14, 0.8], along: [-0.8, 0], ...OUTER_RING },
    ],
  },
};
/** Those who get ready for an enemy, and from how many metres on. */
const READIES: Readonly<Record<string, number>> = {
  breaker: CLOSE_M,
  roadheader: CLOSE_M,
  excavator: 12,
  walker: CLOSE_M,
  slinger: REACH_M,
  quillback: RAISES_M,
  burster: SWELLS_M,
  gun_drone: SHOOTS_M,
};
interface Face {
  portrait?: string;
  mark: string;
  /** Its picture is wide rather than high, and nothing stands above it there. */
  low?: true;
}
/** How a kind of unit is shown on the page: files in `src/sight/portraits` and `marks`. */
export const FACES: Readonly<Record<string, Face>> = {
  rifle_squad: { portrait: "rifleman", mark: "rifle" },
  machine_gun_squad: { portrait: "machine-gunner", mark: "machine-gun" },
  // It is shown with those it belongs to.
  ammo_drone: { mark: "ammo-drone" },
  mortar_squad: { portrait: "mortar-carrier", mark: "mortar" },
  missile_team: { portrait: "missile-team", mark: "missile-team" },
  engineer_squad: { portrait: "engineer", mark: "engineer" },
  carver_pack: { portrait: "creature", mark: "creature" },
  brood_carrier: { portrait: "brood-carrier", mark: "brood-carrier" },
  delver: { portrait: "delver", mark: "delver", low: true },
  latcher_pack: { portrait: "latcher", mark: "latcher", low: true },
  burster: { portrait: "burster", mark: "burster" },
  breaker: { portrait: "breaker", mark: "breaker" },
  slinger: { portrait: "slinger", mark: "slinger" },
  light_vehicle: { portrait: "scout-car", mark: "scout-car", low: true },
  heavy_vehicle: { portrait: "tank", mark: "tank", low: true },
  hand_squad: { portrait: "hand", mark: "hand" },
  driller_team: { portrait: "driller", mark: "driller" },
  rigger_team: { portrait: "rigger", mark: "rigger" },
  charge_thrower: { portrait: "charge-thrower", mark: "charge-thrower", low: true },
  hauler: { portrait: "hauler", mark: "hauler", low: true },
  roadheader: { portrait: "roadheader", mark: "roadheader", low: true },
  excavator: { portrait: "excavator", mark: "excavator", low: true },
  rod_gun: { portrait: "rod-gun", mark: "rod-gun", low: true },
  gun_drone: { portrait: "gun-drone", mark: "gun-drone", low: true },
  flak_car: { portrait: "flak-car", mark: "flak-car", low: true },
  gunship: { portrait: "gunship", mark: "gunship", low: true },
  quillback: { portrait: "quillback", mark: "quillback" },
  flock: { portrait: "flock", mark: "flock", low: true },
  scrap_thrower: { portrait: "scrap-thrower", mark: "scrap-thrower", low: true },
  lifter: { portrait: "lifter", mark: "lifter", low: true },
  walker: { portrait: "walker", mark: "walker", low: true },
};
/** Which bone a mesh is for, of what comes in parts and is not a vehicle. */
const NAMED: Readonly<Record<string, (name: string) => number | undefined>> = {
  ...Object.fromEntries(Object.keys(FLIERS).map((model) => [model, boneOfFlier])),
  walker: boneOfWalker,
  gun_drone: boneOfGunDrone,
};
const UNKNOWN: Look = {
  model: "",
  body: "vehicle",
  footing: 0,
  paintFrom: 1,
  paintWidth: 1,
  brightness: 1,
};

const FILES = import.meta.glob<string>("../models/*.glb", {
  query: "?url",
  import: "default",
  eager: true,
});

/**
 * How fast things move up and down on screen, in metres per second, on top of
 * what following a slope takes. The simulation has no heights for entities, so
 * climbing out of a trench would otherwise be a jump.
 */
const CLIMB_RATE = 4;
/** How long it takes to appear or to vanish at the edge of what is seen. */
const FADE_SECONDS = 0.22;
/** Shadows reach into view from things this far outside it. */
const SHADOW_REACH_M = 8;

/** A shot that hits somebody ends this close to where they are drawn. */
const HITS_M = 0.9;

/** Whoever is this close to the middle of a vehicle that crosses a trench ducks. */
const OVERHEAD_M = 4.4;

const FALLING_SECONDS = 0.45;
const LYING_SECONDS = 26;
/** How old a wreck is at least that somebody comes across. */
const FOUND_SECONDS = 10;
const SINKING_SECONDS = 4;
/** More bodies than this and the oldest go early. */
const MOST_FALLEN = 260;
const BURNT = new THREE.Color(0x14110e);
/** How much is left of the colour of what is shut down. */
const FADED = 0.3;

interface Walker {
  x: number;
  y: number;
  z: number;
  /** Who plays it. Nobody while its model is unknown. */
  actor: Actor<unknown> | undefined;
  /** Who it looks like, and which copy of that is in the picture. */
  figures: Figures<unknown> | undefined;
  copy: number | undefined;
  /** How it lies on its tracks. Forgotten while it is out of the picture. */
  rest: Ride | undefined;
  /** Where it was drawn last and whose it is, in or out of the picture. */
  drawnX: number;
  drawnZ: number;
  heading: number;
  owner: number;
  /** How it was drawn last, if it was in the picture. */
  last: { standing: Standing; colour: THREE.Color } | undefined;
  /** How much of it is there, from 0 to 1. */
  part: number;
  /** On its way up out of the ground, in metres per second. */
  emerges: number | undefined;
  /** How deep it is in the pit of a tunnel. */
  deep: number;
  /** Whether it is on the back of a machine. */
  rides: boolean;
  /** What it is, and how fast it goes, in metres per second. */
  kind: number;
  pace: number;
  seen: number;
}

interface Settling {
  settler: Settler<unknown>;
  figures: Figures<unknown>;
  colour: THREE.Color;
}

interface Fallen {
  look: Look;
  owner: number;
  x: number;
  z: number;
  heading: number;
  /** How far round it turns as it falls. */
  turn: number;
  age: number;
  figures: Figures<unknown> | undefined;
  actor: Actor<unknown> | undefined;
  /** How it falls. Decided when it is first in the picture. */
  death: ((age: number) => unknown) | undefined;
  /** How it holds itself once it no longer moves. */
  still: { pose: unknown; bones: Float32Array } | undefined;
  /** How it lies on its tracks, which nothing changes any more. */
  rest: Rest | undefined;
  /** For those who fell in a trench with a ledge. */
  fall: Fall | undefined;
  /** The same for a drone, which stays on the floor. */
  ledge: Ledge | undefined;
  floor: number;
  /** Nothing hit it. */
  shutDown: boolean;
}

/** Places over the ground, as seen from somebody who stands there. */
function around(
  { x, z, heading }: { x: number; z: number; heading: number },
  places: readonly Around[],
  ground: TerrainField,
): THREE.Vector3[] {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  return places.map(({ right, ahead, high }) => {
    const [atX, atZ] = [x + right * cos + ahead * sin, z + right * sin - ahead * cos];
    return new THREE.Vector3(atX, ground.heightAt(atX, atZ) + high, atZ);
  });
}

function flung(
  at: { x: number; z: number; heading: number },
  scoops: readonly Scoop[],
  ground: TerrainField,
): { at: THREE.Vector3; way: THREE.Vector3 }[] {
  const [sin, cos] = [Math.sin(at.heading), Math.cos(at.heading)];
  return around(at, scoops, ground).flatMap((from, i) => {
    const way = scoops[i]?.way;
    if (!way) return [];
    const { right, ahead, high } = way;
    const to = new THREE.Vector3(right * cos + ahead * sin, high, right * sin - ahead * cos);
    return [{ at: from, way: to }];
  });
}

const lying = ({ climb, bank, y }: Rest, ground: number) => ({ climb, bank, over: y - ground });

/** Where those are drawn who are inside structures or at their doors. */
type Doors = Pick<Indoors, "place" | "within" | "floorAt">;

export class UnitView {
  /** Without it nobody is seen inside a structure. */
  indoors: Doors | undefined;
  /** Says whether the player's new ones come up out of the ground at a place. */
  emergesAt: ((x: number, z: number, tall: number) => boolean) | undefined;
  /** Where heavy feet have come down in this frame, or somebody out of the air. */
  readonly trodden: THREE.Vector3[] = [];
  /** Where earth has just been thrown, and how fast it goes. */
  readonly scooped: { at: THREE.Vector3; way: THREE.Vector3 }[] = [];
  /** What can be struck, besides people and vehicles. */
  walls: () => readonly Walls[] = () => [];
  /** Where the tunnels begin and end. */
  mouths: () => readonly Mouth[] = () => [];
  readonly passages: Passages;
  /** Where buildings have just begun that somebody turned into. */
  sites: () => readonly Site[] = () => [];
  readonly object = new THREE.Group();
  /** Resolves when every model has loaded. */
  readonly ready: Promise<unknown>;

  readonly #kinds: () => readonly UnitKind[];
  readonly #weapons: () => readonly WeaponKind[];
  readonly #meshes = new Map<string, THREE.InstancedMesh>();
  readonly #figures = new Map<string, Figures<unknown>>();
  readonly #walkers = new Map<number, Walker>();
  readonly #colours = TEAM_COLOURS.map((hex) => new THREE.Color(hex));
  readonly #frustum = new THREE.Frustum();
  readonly #sphere = new THREE.Sphere();
  readonly #matrix = new THREE.Matrix4();
  readonly #faded = new THREE.Color();
  readonly #steps: FiringSteps;
  readonly #fallen: Fallen[] = [];
  readonly #settlers: Settling[] = [];
  readonly #ledges: Ledges;
  readonly #places: TrenchPlaces;
  readonly #vehicles: { x: number; z: number }[] = [];
  /** The middle of everybody who flies, also of those who have just been shot down. */
  readonly #flying: { x: number; y: number; z: number; high: boolean }[] = [];
  readonly #atHand: AtHand;
  /** Everybody as they were drawn last. */
  #before: Frame | undefined;
  readonly #player: number;
  #frame = 0;
  /** The frame in which everybody was new. */
  #first = 1;

  /** What the terrain knows of the timber in trenches, and of what is seen. */
  constructor(
    kinds: () => readonly UnitKind[],
    weapons: () => readonly WeaponKind[],
    { ledges, seen, wood }: { ledges: Ledges; seen: SeenGround; wood: THREE.Material },
    player: number,
  ) {
    this.#player = player;
    this.passages = new Passages(player);
    this.#ledges = ledges;
    this.#places = new TrenchPlaces(ledges);
    this.#kinds = kinds;
    this.#atHand = new AtHand(kinds, () => this.walls());
    this.#weapons = weapons;
    this.#steps = new FiringSteps(wood);
    this.object.add(this.#steps.mesh);
    const marker = new THREE.CapsuleGeometry(0.45, 0.9, 3, 8).translate(0, 0.9, 0);
    this.#add("", marker, new THREE.MeshStandardMaterial());
    const loader = new GLTFLoader();
    const load = async (
      model: string,
      boneOf: ((name: string) => number | undefined) | undefined,
    ): Promise<{ geometry: THREE.BufferGeometry; map: THREE.Texture | null }> => {
      const file = await loader.loadAsync(FILES[`../models/${model}.glb`] ?? model);
      const meshes: THREE.Mesh[] = [];
      file.scene.traverse((part) => {
        if (part instanceof THREE.Mesh) meshes.push(part);
      });
      const [{ geometry, material }] = meshes as [THREE.Mesh];
      const { map } = material as THREE.MeshStandardMaterial;
      // Three.js changes a name that something in the file had already.
      const parts = meshes.map((mesh) => [mesh.userData.name as string, mesh.geometry] as const);
      return { geometry: boneOf ? joined(boneOf, new Map(parts)) : geometry, map };
    };
    // Some differ only in what they wear, and share a model.
    const all = [...Object.values(LOOKS), ...Object.values(CARRIERS)];
    const looks = new Map(all.map((look) => [look.model, look]));
    this.ready = Promise.all(
      [...looks.values()].map(async (look) => {
        const machines: Partial<Record<string, Rig>> = MACHINES;
        const rig = machines[look.model];
        const bones = rig ? (name: string) => boneNamed(rig, name) : NAMED[look.model];
        const { geometry, map } = await load(look.model, bones);
        const paint = { ...look, rig };
        const figures = new JOINTED[look.body](look.model, geometry, map, paint, MAX_PER_MODEL);
        seen.cover(figures.mesh.material as THREE.Material, { fades: true });
        this.#figures.set(look.model, figures);
        this.object.add(figures.mesh);
      }),
    );
  }

  /**
   * Those who died fall down where they stood. If `atPort` says that this was
   * inside a structure, one has to see into it.
   */
  show(events: readonly BattleEvent[], atPort: (x: number, z: number) => boolean): void {
    const spent = spentIn(events, this.#weapons());
    for (const event of events) {
      const walker = this.#walkers.get(event.entity);
      if (event.type === "shot" || event.type === "launch") {
        const { x, z, toX, toZ } = event;
        const { melee } = this.#weapons()[event.weapon] ?? {};
        const struck = melee && this.#before && this.#atHand.struck(this.#before, x, z, toX, toZ);
        const [east, north] = [toX - x, z - toZ];
        const away = Math.hypot(east, north);
        walker?.actor?.fire(Math.atan2(east, north), struck || undefined, away);
      }
      // It was there all the time, and does not burst now.
      const found = event.type === "wreck";
      if (event.type !== "death" && !found) continue;
      // They fall, and do not fade.
      this.#walkers.delete(event.entity);
      this.passages.forget(event.entity);
      if (event.type === "death" && spent.has(event.entity)) continue;
      const laid = atPort(event.x, event.z) ? this.indoors?.within(event.x, event.z) : event;
      if (!laid) continue;
      const { owner, entity } = event;
      const look = this.#lookOf(event.kind, event.weapon);
      const figures = this.#figures.get(look.model);
      const luck = ((entity * 37) % 100) / 100;
      const place = this.#places.of(entity);
      const { x, z } = place?.between ? place : laid;
      const heading = event.heading + (walker?.actor?.turned ?? 0);
      const fall =
        place?.between && look.body === "soldier"
          ? fallFrom(place, place.floor, heading, this.#ledges, luck)
          : undefined;
      const { body } = look;
      const drops = place?.between && body === "drone";
      const shutDown = event.type === "death" && event.shutDown === true;
      this.#fallen.push({
        look,
        owner,
        x,
        z,
        heading,
        turn: fall?.turn ?? (FALLS_STRAIGHT.has(body) ? 0 : luck - 0.5),
        age: found ? FOUND_SECONDS : 0,
        figures,
        actor:
          walker?.actor && walker.figures === figures
            ? walker.actor
            : figures?.cast(entity, look.kit),
        death: undefined,
        still: undefined,
        rest: walker?.rest,
        fall,
        ledge: drops ? this.#ledgeOf(place) : undefined,
        floor: place?.floor ?? 0,
        shutDown,
      });
      if (this.#fallen.length > MOST_FALLEN) {
        // Wrecks stay for as long as the simulation has them.
        const oldest = this.#fallen.findIndex(({ look }) => !isWreck(look));
        this.#fallen.splice(Math.max(0, oldest), 1);
      }
    }
  }

  /** Forgets the dead, for a new battle. */
  clear(): void {
    this.#fallen.length = 0;
    this.#settlers.length = 0;
    this.#walkers.clear();
    this.passages.clear();
    this.#places.clear();
    this.#before = undefined;
    this.#first = this.#frame + 1;
  }

  #lookOf(kind: number, weapon: number): Look {
    const carrier = CARRIERS[this.#weapons()[weapon]?.name ?? ""];
    return carrier ?? LOOKS[this.#kinds()[kind]?.name ?? ""] ?? UNKNOWN;
  }

  /** `seconds` are those of the battle, and `real` ones go by during a pause too. */
  update(
    frame: Frame,
    seconds: number,
    ground: TerrainField,
    lens: THREE.Camera,
    real: number,
  ): void {
    this.#frame++;
    this.#matrix.multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse);
    this.#frustum.setFromProjectionMatrix(this.#matrix);
    for (const mesh of this.#meshes.values()) mesh.count = 0;
    for (const { mesh } of this.#figures.values()) mesh.count = 0;
    this.#places.start();
    this.#findVehicles(frame);
    this.#steps.start();
    this.passages.begin(this.mouths());
    this.trodden.length = this.scooped.length = this.#flying.length = 0;

    for (let i = 0; i < frame.count; i++) {
      const packed = frame.packed[i] ?? 0;
      const [id, heading] = [frame.ids[i] ?? 0, frame.heading[i] ?? 0];
      const indoor = this.indoors ? this.indoors.place(frame, i) : !isInside(packed) && undefined;
      const kind = this.#kinds()[ownKindIn(packed)];
      if (indoor === false) {
        if (kind?.uses_tunnels) this.passages.isBelow(id);
        // Whoever goes into a tunnel far from its mouth fades like anybody else who is gone.
        const last = this.#walkers.get(id);
        if (!last || !kind?.uses_tunnels || this.#goesIn(last)) this.#walkers.delete(id);
        continue;
      }
      const owner = ownerIn(packed);
      const at = { x: indoor?.x ?? frame.x[i] ?? 0, z: indoor?.z ?? frame.z[i] ?? 0 };
      const state = frame.state[i] ?? 0;
      const aim = frame.aim[i] ?? heading;
      const look = this.#lookOf(ownKindIn(packed), weaponIn(state));
      const known = this.#walkers.get(id);
      const tall = this.#figures.get(look.model)?.tall ?? 0;
      const from =
        known || this.#frame === this.#first
          ? undefined
          : this.passages.comesUp(id, { ...at, heading, owner, kind, tall });
      const climbs = this.passages.place(id, at.x, at.z, seconds);
      const { x, z } = climbs ?? at;
      const over = ground.heightAt(x, z);
      const flight = flightOf(kind);
      const aloft = flight !== undefined;
      const mount = mountOf(frame, this.#kinds(), i);
      const deck = mount === undefined ? 0 : this.#deckOf(frame, mount);
      const height = indoor?.y ?? (aloft ? flownOver(ground, x, z) : over + deck);
      const [dx, dz] = known ? [x - known.x, z - known.z] : [0, 0];
      const stay =
        aloft || mount !== undefined || WRECKS.has(look.body)
          ? undefined
          : this.#places.advance(
              id,
              {
                x,
                z,
                ground: height,
                // Nobody changes sides with a gun that is set up.
                heading: gunIn(state) === Gun.packed ? heading : aim,
                inTrench: ground.isTrench(x, z),
                climbs: look.body === "soldier" && !look.staysDown && !isWorking(packed),
              },
              seconds,
            );
      const fresh = !known && this.#frame !== this.#first && owner === this.#player && !from;
      const walker = this.#ease(id, x, stay?.y ?? height, z, seconds);
      if (climbs || walker.deep > 0)
        [walker.y, walker.deep] = [height - (climbs?.deep ?? 0), climbs?.deep ?? 0];
      const { actor, figures } = this.#cast(id, walker, look);
      const up = actor?.flies ?? flight;
      if (up !== undefined) this.#flying.push({ x, y: walker.y + up, z, high: isHigh(kind) });
      if (from === "ground" || (fresh && figures && this.emergesAt?.(x, z, tall))) {
        const { deep, rate } = emerging(tall);
        walker.emerges = rate;
        walker.y -= deep;
      }
      const drawn = stay?.between ? stay : { x, z };
      const went = { x: drawn.x - walker.drawnX, z: drawn.z - walker.drawnZ };
      Object.assign(walker, { drawnX: drawn.x, drawnZ: drawn.z, heading, owner });
      walker.kind = ownKindIn(packed);
      walker.rides = mount !== undefined;
      if (seconds > 0) {
        walker.pace += (Math.hypot(dx, dz) / seconds - walker.pace) * Math.min(1, 5 * seconds);
      }
      const whole = owner === this.#player || this.#frame === this.#first;
      walker.part = whole || climbs ? 1 : Math.min(1, walker.part + real / FADE_SECONDS);
      walker.last = undefined;
      if (actor) {
        const forwards = dx * Math.sin(heading) >= dz * Math.cos(heading);
        const now = situation(ground, x, z, heading, aim, packed, state, stay, walker.y);
        if (stay?.between) now.ledge = this.#ledgeOf(stay);
        now.door = indoor?.door;
        if (indoor?.y !== undefined) {
          now.ground = level;
          // Whoever keeps down in there does not lie on the floor.
          now.dugIn ||= !indoor.door;
        }
        now.went = went;
        now.over = walker.y + walker.deep - over;
        if (climbs) now.ground = this.passages.slope(id, x, z, now);
        if (walker.rest) now.lies = lying(walker.rest, over);
        const readies = READIES[look.model];
        if (readies) now.prey = this.#atHand.nearest(frame, i, readies);
        actor.advance(Math.hypot(dx, dz) * (forwards ? 1 : -1), now, seconds);
      }
      // Of those who fly high, the shadow can be in the picture without them.
      if (!this.#inView(x, walker.y, z) && !(up && this.#inView(x, walker.y + up, z))) {
        walker.rest = undefined;
        continue;
      }
      const colour = this.#colours[owner % this.#colours.length] ?? BURNT;
      if (look.tracks) {
        const rest = lie(ground, look.tracks, heading, x, z);
        if (walker.rest) settle(walker.rest, rest, Math.hypot(dx, dz), seconds);
        else walker.rest = rest;
      }
      const { rest } = walker;
      const above = rest ? 0 : walker.y - over;
      if (actor && figures) {
        this.#standOn(actor, x, height, z, heading);
        const turned = heading + (actor.turned ?? 0);
        const standing = { x, z, above, heading: turned, rest, level: indoor?.y !== undefined };
        const at = stay?.between ? this.#aside(standing, stay, walker.y, ground) : standing;
        walker.copy = figures.show(at, actor.pose(), ground, colour, {
          part: walker.part,
          wears: actor.wears,
        });
        walker.last = { standing: at, colour };
        if (actor.treads?.length) this.trodden.push(...around(at, actor.treads, ground));
        if (actor.scoops?.length) this.scooped.push(...flung(at, actor.scoops, ground));
        continue;
      }
      place(this.#matrix, ground, look, heading, x, above - SETTLED_M, z);
      this.#draw(look, colour);
    }
    this.#before = frame;
    this.#drawFallen(ground, seconds);
    this.#drawPassing(ground, seconds);
    this.#drawLeaving(ground, real);
    this.#drawSettling(ground, seconds);
    for (const mesh of this.#meshes.values()) uploadInstances(mesh);
    this.#steps.finish();
    for (const figures of this.#figures.values()) figures.upload();
  }

  /** How high over the ground somebody stands who is on the back of a machine. */
  #deckOf({ packed, state }: Frame, mount: number): number {
    const { model } = this.#lookOf(ownKindIn(packed[mount] ?? 0), weaponIn(state[mount] ?? 0));
    return DECK * (this.#figures.get(model)?.tall ?? 0);
  }

  #goesIn(walker: Walker): boolean {
    const { drawnX: x, drawnZ: z, kind } = walker;
    return this.passages.goesIn({ ...walker, x, z, kind: this.#kinds()[kind] });
  }

  /** Those who go into a tunnel. */
  #drawPassing(ground: TerrainField, seconds: number): void {
    this.passages.advance(ground, seconds);
    for (const { diver, figures, owner } of this.passages.divers) {
      const at = diver.standing;
      if (!this.#inView(at.x, ground.heightAt(at.x, at.z), at.z)) continue;
      const colour = this.#colours[owner % this.#colours.length] ?? BURNT;
      figures.show(at, diver.pose(), ground, colour);
    }
  }

  /** Those who have turned into a building sit down where it grows. */
  #drawSettling(ground: TerrainField, seconds: number): void {
    const all = this.#settlers;
    if (all.length === 0) return;
    const standing = new Set(this.sites().map(({ id }) => id));
    for (const { settler, figures, colour } of all) {
      if (!standing.has(settler.site.id)) settler.leave();
      settler.advance(ground, seconds);
      const at = settler.standing;
      if (!this.#inView(at.x, ground.heightAt(at.x, at.z), at.z)) continue;
      figures.show(at, settler.pose(), ground, colour);
    }
    const over = all.findIndex(({ settler }) => settler.over);
    if (over >= 0) all.splice(over, 1);
  }

  /** Whether somebody who is no longer there has turned into a building. */
  #settles({ actor, figures, drawnX: x, drawnZ: z, heading, owner }: Walker): boolean {
    if (!actor?.sit || !figures) return false;
    const taken = new Set(this.#settlers.map(({ settler }) => settler.site.id));
    const site = siteFor(this.sites(), owner, x, z, taken);
    if (!site) return false;
    const colour = this.#colours[owner % this.#colours.length] ?? BURNT;
    const standing = { x, z, heading, above: 0 };
    this.#settlers.push({ settler: new Settler(actor, standing, site), figures, colour });
    return true;
  }

  /** Whoever is no longer there has gone out of sight, and fades. */
  #drawLeaving(ground: TerrainField, real: number): void {
    for (const [id, walker] of this.#walkers) {
      if (walker.seen === this.#frame) continue;
      const goes = walker.owner !== this.#player && this.#goesIn(walker);
      if (goes || this.#settles(walker)) {
        this.#walkers.delete(id);
        continue;
      }
      const { actor, figures, last } = walker;
      walker.part -= real / FADE_SECONDS;
      walker.copy = undefined;
      if (!last || !actor || !figures || walker.part <= 0) this.#walkers.delete(id);
      else {
        const { part } = walker;
        const { standing, colour } = last;
        figures.show(standing, actor.pose(), ground, colour, { part, wears: actor.wears });
      }
    }
  }

  #findVehicles(frame: Frame): void {
    this.#vehicles.length = 0;
    const kinds = this.#kinds();
    for (let i = 0; i < frame.count; i++) {
      if (!kinds[kindIn(frame.packed[i] ?? 0)]?.steers) continue;
      this.#vehicles.push({ x: frame.x[i] ?? 0, z: frame.z[i] ?? 0 });
    }
  }

  #ledgeOf({ x, z, climbed, up, wall }: Readonly<Place>): Ledge {
    const over = (v: { x: number; z: number }) => Math.hypot(v.x - x, v.z - z) < OVERHEAD_M;
    const below = climbed > 0 && this.#vehicles.some(over);
    return { climbed, up, wall, below };
  }

  /** In a trench they stand where there is room for them. */
  #aside(standing: Standing, { x, z }: Readonly<Place>, y: number, ground: TerrainField): Standing {
    return { ...standing, x, z, above: y - ground.heightAt(x, z), level: true };
  }

  /** How many are on their way up out of the ground, for tests. */
  get climbing(): number {
    return [...this.#walkers.values()].filter(({ emerges }) => emerges !== undefined).length;
  }

  /**
   * Where someone is drawn, if that is not where the simulation has them: on the
   * ledge in a trench, on the floor between both, on the back of a machine, or high up.
   */
  readonly whereDrawn: WhereDrawn = (entity) => {
    const place = this.#places.of(entity);
    const walker = this.#walkers.get(entity);
    if (walker && this.passages.isClimbing(entity)) {
      return { x: walker.drawnX, y: walker.y + walker.deep, z: walker.drawnZ };
    }
    const flies = walker?.actor?.flies;
    if (walker && flies !== undefined) {
      return { x: walker.drawnX, y: walker.y + flies, z: walker.drawnZ };
    }
    if (walker?.rides) return { x: walker.drawnX, y: walker.y, z: walker.drawnZ };
    if (!place?.between || !walker) return undefined;
    return { x: place.x, y: walker.y, z: place.z };
  };

  /** Puts the step there that someone needs to see over an edge. */
  #standOn({ step }: Actor<unknown>, x: number, y: number, z: number, heading: number): void {
    if (!step) return;
    const { right, ahead, high } = step;
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const [dx, dz] = [right * cos + ahead * sin, right * sin - ahead * cos];
    this.#steps.add(x + dx, y, z + dz, heading + Math.atan2(right, ahead), high);
  }

  /** Steps that gunners stand on now, for tests. */
  get steps(): number {
    return this.#steps.mesh.count;
  }

  /** What someone is seen doing, for tests. */
  doing(entity: number): string | undefined {
    return this.#walkers.get(entity)?.actor?.doing;
  }

  /** How something lies on its tracks, for tests. */
  rest(entity: number): Readonly<Rest> | undefined {
    return this.#walkers.get(entity)?.rest;
  }

  /** Where the muzzle of someone's gun is, if it is in the picture, or where they throw from. */
  muzzle(entity: number): THREE.Vector3 | undefined {
    const { actor, figures, copy } = this.#walkers.get(entity) ?? {};
    if (copy === undefined) return undefined;
    if (actor?.throws) return figures?.beside(copy, actor.throws);
    return figures?.muzzle(copy, actor?.barrel);
  }

  /** How high somebody is who flies over a place, if anybody does. Aircraft are higher up. */
  aloftAt(x: number, z: number, high: boolean): number | undefined {
    const [near] = this.#flying
      .filter((at) => at.high === high)
      .map((at) => ({ y: at.y, away: Math.hypot(at.x - x, at.z - z) }))
      .filter(({ away }) => away < HITS_M)
      .sort((a, b) => a.away - b.away);
    return near?.y;
  }

  /** Where a blow lands that someone has just struck, if they are in the picture. */
  landing(entity: number, ground: TerrainField): THREE.Vector3[] | undefined {
    const { actor, last } = this.#walkers.get(entity) ?? {};
    return last && actor?.landing && around(last.standing, actor.landing, ground);
  }

  /** Has someone begin to throw. It leaves their hand `RELEASE_SECONDS` later. */
  throw(entity: number, bearing: number, way?: "over" | "under"): void {
    this.#walkers.get(entity)?.actor?.throw?.(bearing, way);
  }

  /** Where the hand is that throws, if that is in the picture. */
  hand(entity: number): THREE.Vector3 | undefined {
    const { figures, copy } = this.#walkers.get(entity) ?? {};
    return copy === undefined ? undefined : figures?.hand(copy);
  }

  /** Where those are drawn who have turned into a building, for tests. */
  get settling(): { x: number; z: number; above: number }[] {
    return this.#settlers.map(({ settler: { standing } }) => {
      const { x, z, above } = standing;
      return { x, z, above };
    });
  }

  /** Who is dead and where they are drawn, for tests. */
  fallen(
    ground: TerrainField,
  ): { model: string; shutDown: boolean; x: number; y: number; z: number; age: number }[] {
    return this.#fallen.map(({ look: { model }, shutDown, fall, age, ...body }) => {
      const pose = body.still?.pose ?? body.death?.(age);
      const high = pose ? body.figures?.height(pose) : 0;
      const { x, z, above } = fall ? during(fall, age) : { ...body, above: high ?? 0 };
      return { model, shutDown, x, y: ground.heightAt(x, z) + above, z, age };
    });
  }

  /** Finds out who plays someone. That changes when they pick up another weapon. */
  #cast(id: number, walker: Walker, look: Look): Walker {
    const figures = this.#figures.get(look.model);
    if (figures !== walker.figures) {
      walker.figures = figures;
      walker.actor = figures?.cast(id, look.kit);
    }
    return walker;
  }

  #inView(x: number, y: number, z: number): boolean {
    this.#sphere.center.set(x, y, z);
    this.#sphere.radius = SHADOW_REACH_M;
    return this.#frustum.intersectsSphere(this.#sphere);
  }

  /** Adds a copy of a model where `#matrix` says. */
  #draw(look: Look, colour: THREE.Color): void {
    const mesh = this.#meshes.get(look.model) ?? this.#meshes.get("");
    if (!mesh || mesh.count === MAX_PER_MODEL) return;
    mesh.setMatrixAt(mesh.count, this.#matrix);
    mesh.setColorAt(mesh.count, colour);
    mesh.count++;
  }

  #drawFallen(ground: TerrainField, seconds: number): void {
    let found = false;
    for (const body of this.#fallen) {
      const { look, x, z, heading } = body;
      const high = ground.heightAt(x, z);
      const seen = this.#inView(x, high, z);
      // It can take some milliseconds to find out how one of these comes to lie,
      // so that is done for one in each frame, and the others wait.
      const asks = look.body === "gunDrone" && !body.death && seen;
      const waits = asks && found;
      found ||= asks;
      if (body.age === 0 && look.body === "aircraft") {
        // The shot that brought it down is still to be drawn.
        this.#flying.push({ x, y: ground.bridged(x, z) + SOARS_M, z, high: true });
      }
      if (body.age === 0 && look.body === "gunDrone") {
        const flown = flownOver(ground, x, z);
        this.#flying.push({ x, y: flown + FLIES_M, z, high: false });
        if (waits && body.actor) {
          // It flies on until then.
          const colour = this.#colours[body.owner % this.#colours.length] ?? BURNT;
          body.figures?.show(
            { x, z, above: flown - high, heading },
            body.actor.pose(),
            ground,
            colour,
          );
          continue;
        }
      }
      body.age += seconds;
      const { age } = body;
      if (isWreck(look) && ground.isWreck(x, z)) body.age = Math.min(age, LYING_SECONDS);
      const sunk = Math.max(0, age - LYING_SECONDS) / SINKING_SECONDS;
      if (!seen || waits) continue;
      if (body.figures) {
        this.#drawBody(ground, body, -SINKS_M[look.body] * sunk);
        const { after = -1, at } = body.actor?.crash ?? {};
        if (at && age >= after && age - seconds < after) {
          this.trodden.push(...around(body, [at], ground));
        }
        continue;
      }
      place(this.#matrix, ground, look, heading, x, -SETTLED_M - 2.6 * sunk, z);
      this.#draw(look, BURNT);
    }
    const gone = this.#fallen.findIndex(({ age }) => age > LYING_SECONDS + SINKING_SECONDS);
    if (gone >= 0) this.#fallen.splice(gone, 1);
  }

  /** Someone with joints, who falls and then lies there. */
  #drawBody(ground: TerrainField, body: Fallen, above: number): void {
    const { figures, actor, age, turn, still, look, fall, ledge, shutDown } = body;
    if (!figures || !actor) return;
    if (look.tracks) body.rest ??= lie(ground, look.tracks, body.heading, body.x, body.z);
    const lies = body.heading + turn;
    if (!body.death) {
      const now = situation(ground, body.x, body.z, lies, lies);
      const rests = body.rest && lying(body.rest, ground.heightAt(body.x, body.z));
      if (look.body === "gunDrone") now.ground = this.#floorAround(ground, body, now.ground);
      body.death = actor.die({ ...now, ledge, lies: rests }, shutDown);
    }
    const pose = still?.pose ?? body.death(age);
    const down = fall && during(fall, age);
    const { x, z } = down ?? body;
    const heading = body.heading + (down?.turned ?? turn * Math.min(1, age / FALLING_SECONDS) ** 2);
    const own = this.#colours[body.owner % this.#colours.length] ?? BURNT;
    const colour = shutDown
      ? this.#faded.copy(own).multiplyScalar(1 - (1 - FADED) * Math.min(1, age))
      : burns(look)
        ? BURNT
        : own;
    const { rest } = body;
    const floor = ledge ? body.floor : this.indoors?.floorAt(x, z);
    const over = floor === undefined ? (down?.above ?? 0) : floor - ground.heightAt(x, z);
    const standing = { x, z, above: above + over, heading, rest, level: floor !== undefined };
    const copy = figures.show(standing, pose, ground, colour, {
      ready: still?.bones,
      wears: actor.wears,
    });
    if (!still && age > figures.stillAfter && copy !== undefined) {
      body.still = { pose, bones: figures.bonesOf(copy) };
    }
  }

  /** The same ground with the ledges on it, for what comes down in a trench. */
  #floorAround(
    ground: TerrainField,
    { x, z, heading }: Fallen,
    bare: Situation["ground"],
  ): Situation["ground"] {
    if (this.#ledges.near(x, z).length === 0) return bare;
    const here = ground.heightAt(x, z);
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    return (right, ahead) => {
      const top = this.#ledges.topAt(x + right * cos + ahead * sin, z + right * sin - ahead * cos);
      const high = bare(right, ahead);
      return top === undefined ? high : Math.max(high, top - here);
    };
  }

  /** Brings someone to a new place without a jump in height. */
  #ease(id: number, x: number, ground: number, z: number, seconds: number): Walker {
    let walker = this.#walkers.get(id);
    if (!walker) {
      walker = {
        x,
        y: ground,
        z,
        actor: undefined,
        figures: undefined,
        copy: undefined,
        rest: undefined,
        drawnX: x,
        drawnZ: z,
        heading: 0,
        owner: 0,
        last: undefined,
        part: 0,
        emerges: undefined,
        ...{ deep: 0, rides: false, kind: -1, pace: 0 },
        seen: 0,
      };
      this.#walkers.set(id, walker);
    }
    const moved = Math.hypot(x - walker.x, z - walker.z);
    const most = (walker.emerges ?? CLIMB_RATE) * seconds + (walker.emerges ? 0 : moved * 1.2);
    if (Math.abs(ground - walker.y) <= most) walker.emerges = undefined;
    walker.y += Math.max(-most, Math.min(most, ground - walker.y));
    walker.copy = undefined;
    [walker.x, walker.z, walker.seen] = [x, z, this.#frame];
    return walker;
  }

  #add(name: string, geometry: THREE.BufferGeometry, material: THREE.Material): void {
    const mesh = new THREE.InstancedMesh(geometry, material, MAX_PER_MODEL);
    prepareInstances(mesh);
    mesh.castShadow = mesh.receiveShadow = true;
    this.#meshes.set(name, mesh);
    this.object.add(mesh);
  }
}
