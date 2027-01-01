/** Turns what happens in the battle into tracers, dirt, smoke and flashes. */

import * as THREE from "three";
import type { Frame } from "../sim/interpolator.ts";
import type { StructureKind, UnitKind, WeaponKind } from "../sim/module.ts";
import { type BattleEvent, isFired, kindIn } from "../sim/snapshot.ts";
import type { Structure } from "../sim/structures.ts";
import type { TerrainField } from "../terrain/field.ts";
import { FLIES_M, flightOf, isHigh, SOARS_M } from "./aloft.ts";
import { IMPACT_SECONDS } from "./breaker/blow.ts";
import { speedOf } from "./flights.ts";
import { dustFrom, type Hole } from "./opening-dust.ts";
import type { Heave } from "./openings.ts";
import { Particles } from "./particles.ts";
import type { How } from "./passages.ts";
import { LANCE_M } from "./slinger/rig.ts";
import { RELEASE_SECONDS } from "./slinger/throw.ts";
import type { SmokeField } from "./smoke/field.ts";
import { Spikes } from "./spikes.ts";
import { Tracers } from "./tracers.ts";
import { Tremors } from "./tremors.ts";

type Point = readonly [x: number, y: number, z: number];

const colour = (hex: number, strength = 1) => new THREE.Color(hex).multiplyScalar(strength);
const FLASH = colour(0xffc46b, 6);
const FIRE = colour(0xff9a3c, 5);
const EMBER = colour(0xffb25a, 3);
const DUST = colour(0xa58c68);
/** Under a foot, and so mostly in the shade. */
const TRODDEN = colour(0x8a7354);
/** Of a heavy blow, which has to show on bright ground as well. */
const SHAKEN = colour(0xc9ad84);
const DIRT = colour(0x5c4630);
const SMOKE = colour(0x4d463d);
const SOOT = colour(0x1d1a17);
const BLOOD = colour(0x3a0d08);
/** Of smoke that blocks the view, and behind what is thrown. */
const WHITE = colour(0xd8cbb8);
const HAZE = colour(0xe8dcc4);
const BONE = colour(0xd9cdb0);
/** What is inside whoever blows up. */
const BILE = colour(0x8a7638);
/** Smoke that comes down spreads about this wide. */
const POP_M = 4.5;

/** Events that happen in the same tick are spread over its length. */
const TICK_SECONDS = 0.05;
const WRECK_SMOKES_SECONDS = 14;
/** Vehicles slower than this raise no dust, in metres per second. */
const DUSTY_SPEED = 2.5;

/** A charge on the ground throws up more earth than it reaches people. */
const MINE_BLAST_M = 2.2;

/** Of whoever blows up, less is seen than how far it reaches. */
const SPENT_SIZE = 0.6;

interface GunLook {
  /** Height of the muzzle above the ground. */
  muzzle: number;
  /** Size of the flash in metres. */
  flash: number;
  tracer: { speed: number; width: number; colour: THREE.Color };
  /** How much dirt a miss throws up. */
  splash: number;
  /** Let go from high up, and not thrown. */
  drops?: true;
}

const RIFLE: GunLook = {
  muzzle: 1.55,
  flash: 0.7,
  tracer: { speed: 260, width: 0.035, colour: colour(0xffd9a0, 1.6) },
  splash: 0.55,
};
const GUNS: Record<string, GunLook> = {
  machine_gun: {
    muzzle: 1.45,
    flash: 1,
    tracer: { speed: 260, width: 0.06, colour: colour(0xffb255, 3.4) },
    splash: 0.7,
  },
  autocannon: {
    muzzle: 2.1,
    flash: 1.5,
    tracer: { speed: 230, width: 0.09, colour: colour(0xffa040, 4) },
    splash: 1.1,
  },
  tank_gun: {
    muzzle: 2.3,
    flash: 3.4,
    tracer: { speed: 300, width: 0.14, colour: colour(0xffc890, 4) },
    splash: 0,
  },
  bolt_gun: {
    muzzle: 1.45,
    flash: 1.3,
    tracer: { speed: 190, width: 0.1, colour: colour(0xffb255, 3.4) },
    splash: 1,
  },
  twin_gun: {
    muzzle: 2.6,
    flash: 1.2,
    tracer: { speed: 230, width: 0.07, colour: colour(0xffa040, 4) },
    splash: 0.9,
  },
  short_gun: {
    muzzle: 2.7,
    flash: 2.8,
    tracer: { speed: 170, width: 0.15, colour: colour(0xffc890, 4) },
    splash: 0,
  },
  sentry_fire: {
    muzzle: 1.9,
    flash: 1,
    tracer: { speed: 260, width: 0.06, colour: colour(0xffb255, 3.4) },
    splash: 0.7,
  },
  pit_gun: {
    muzzle: 1.7,
    flash: 3.2,
    tracer: { speed: 300, width: 0.14, colour: colour(0xffc890, 4) },
    splash: 1.8,
  },
  tower_rivets: {
    muzzle: 6.4,
    flash: 1.1,
    tracer: { speed: 200, width: 0.08, colour: colour(0xffa040, 3.4) },
    splash: 0.8,
  },
  post_guns: {
    muzzle: 7.4,
    flash: 1.3,
    tracer: { speed: 260, width: 0.08, colour: colour(0xffb255, 3.6) },
    splash: 0.9,
  },
  house_rivets: {
    muzzle: 7,
    flash: 1.4,
    tracer: { speed: 200, width: 0.1, colour: colour(0xffa040, 3.6) },
    splash: 1,
  },
  drill_rod: {
    muzzle: 1.85,
    flash: 2.6,
    tracer: { speed: 380, width: 0.12, colour: colour(0xdfe8ff, 3.4) },
    splash: 1.6,
  },
  drone_gun: {
    muzzle: 2.8,
    flash: 0.8,
    tracer: { speed: 260, width: 0.05, colour: colour(0xffb255, 3) },
    splash: 0.6,
  },
  deck_gun: {
    muzzle: 3.6,
    flash: 1,
    tracer: { speed: 240, width: 0.06, colour: colour(0xffa040, 3.4) },
    splash: 0.7,
  },
  launcher: {
    muzzle: 1.6,
    flash: 1.8,
    tracer: { speed: 95, width: 0.13, colour: colour(0xffb060, 5) },
    splash: 0,
  },
  mortar: {
    muzzle: 1.3,
    flash: 1.4,
    tracer: { speed: 0, width: 0, colour: FLASH },
    splash: 0,
  },
  flak_guns: {
    muzzle: 2.3,
    flash: 1.5,
    tracer: { speed: 240, width: 0.09, colour: colour(0xffc060, 4) },
    splash: 0.9,
  },
  rockets: {
    muzzle: SOARS_M,
    flash: 1.6,
    tracer: { speed: 95, width: 0.13, colour: colour(0xffb060, 5) },
    splash: 0,
  },
  scrap_cannon: {
    muzzle: 2.5,
    flash: 3,
    tracer: { speed: 150, width: 0.16, colour: colour(0xffa040, 3) },
    splash: 0,
  },
  drop_charge: {
    muzzle: SOARS_M,
    flash: 0,
    tracer: { speed: 0, width: 0, colour: FLASH },
    splash: 0,
    drops: true,
  },
  charge_launcher: {
    muzzle: 2.5,
    flash: 2.4,
    tracer: { speed: 0, width: 0, colour: FLASH },
    splash: 0,
  },
};

interface BoneLook {
  /** In metres, and no two of some kinds are equal. */
  long: number;
  varies: number;
  thick: number;
  /** Where it comes from if nobody sees that: metres over the ground. */
  high: number;
  /** So long after the simulation says so. */
  after: number;
}
/** What the swarm throws. */
const BONES: Record<string, BoneLook> = {
  spikes: { long: 2.1, varies: 0.2, thick: 0.095, high: 2.5, after: 0 },
  hive_spikes: { long: 2.6, varies: 0.2, thick: 0.12, high: 2.5, after: 0 },
  quills: { long: 1.1, varies: 0.2, thick: 0.05, high: 1.3, after: 0 },
  bone_lance: { long: LANCE_M, varies: 0, thick: 0.11, high: 3, after: RELEASE_SECONDS },
};

/** A shot that misses an aircraft goes by this far above or below it, in metres. */
const GOES_BY_M = 3;

/** How far above the edge in front of someone a shot goes when the gun is below it. */
const LIP_M = 0.25;

export class Effects {
  readonly object = new THREE.Group();
  readonly tremors = new Tremors();
  readonly #particles: Particles;
  readonly #tracers = new Tracers();
  readonly #spikes: Spikes;
  readonly #ground: TerrainField;
  readonly #kinds: () => readonly UnitKind[];
  readonly #weapons: () => readonly WeaponKind[];
  readonly #structures: () => readonly StructureKind[];
  readonly #slitAt: (x: number, z: number) => number | undefined;
  readonly #floorAt: (x: number, z: number) => number | undefined;
  readonly #muzzleOf: (entity: number) => THREE.Vector3 | undefined;
  /** Where something heavy comes down. */
  readonly #landingOf: (entity: number) => readonly THREE.Vector3[] | undefined;
  readonly #gunHeight: (structure: number) => number | undefined;
  /** How high somebody is who flies there. */
  readonly #aloftAt: (x: number, z: number, high: boolean) => number | undefined;
  #nextWisp = 0;
  readonly #wrecks: { x: number; z: number; left: number; next: number }[] = [];
  /** Where vehicles were last seen, and the distance since their last dust. */
  readonly #tracks = new Map<number, { x: number; z: number; gone: number; seen: number }>();
  #frame = 0;

  constructor(
    ground: TerrainField,
    sun: THREE.Vector3,
    smoke: SmokeField,
    kinds: () => readonly UnitKind[],
    weapons: () => readonly WeaponKind[],
    structures: () => readonly StructureKind[],
    slitAt: (x: number, z: number) => number | undefined,
    floorAt: (x: number, z: number) => number | undefined,
    muzzleOf: (entity: number) => THREE.Vector3 | undefined,
    landingOf: (entity: number) => readonly THREE.Vector3[] | undefined,
    gunHeight: (structure: number) => number | undefined,
    aloftAt: (x: number, z: number, high: boolean) => number | undefined,
  ) {
    this.#landingOf = landingOf;
    this.#slitAt = slitAt;
    this.#floorAt = floorAt;
    this.#muzzleOf = muzzleOf;
    this.#gunHeight = gunHeight;
    this.#aloftAt = aloftAt;
    this.#ground = ground;
    this.#kinds = kinds;
    this.#weapons = weapons;
    this.#structures = structures;
    this.#particles = new Particles(sun, smoke);
    this.#spikes = new Spikes(sun);
    this.object.add(this.#particles.object, this.#tracers.object, this.#spikes.object);
  }

  clear(): void {
    this.#particles.clear();
    this.#tracers.clear();
    this.#spikes.clear();
    this.tremors.clear();
    this.#wrecks.length = 0;
    this.#tracks.clear();
  }

  show(events: readonly BattleEvent[]): void {
    for (const event of events) {
      const weapon = this.#weapons()[event.weapon];
      const look = GUNS[weapon?.name ?? ""] ?? RIFLE;
      const bone = BONES[weapon?.name ?? ""];
      const delay = Math.random() * TICK_SECONDS;
      const wide = (weapon?.blast_cm ?? 0) / 100;
      const strikes = event.type === "shot" && weapon?.melee;
      const landing = strikes ? this.#landings(event, wide > 0) : undefined;
      if (landing) {
        for (const at of landing) {
          this.#pound(at);
          if (wide > 0) this.#quake(at, wide);
        }
      } else if (event.type === "shot" && weapon?.melee) this.#slash(event, delay);
      else if (event.type === "shot" && bone) this.#spike(event, weapon?.name, bone, delay);
      else if (event.type === "shot") this.#shot(event, look, delay);
      else if (event.type === "launch") this.#launch(event, look, delay);
      else if (event.type === "throw") {
        if (!isFired(event)) continue;
        this.#launch(event, look, delay);
        this.pop(event.toX, event.toZ, event.seconds);
      } else if (event.type === "blast") {
        if (weapon?.spends_itself) {
          this.#blast(event.x, event.z, SPENT_SIZE * wide);
          this.dust(event.x, event.z, 5, BILE);
          continue;
        }
        // Nothing explodes where somebody strikes. The blow has shown that already.
        if (weapon?.melee) continue;
        const radius = weapon?.name === "mine" ? MINE_BLAST_M : (weapon?.blast_cm ?? 300) / 100;
        if (event.high) this.#burstAloft(event.x, event.z, radius);
        else this.#blast(event.x, event.z, radius);
      } else if (event.type === "collapse") {
        this.#fall(event.x, event.z, (this.#structures()[event.kind]?.width_cm ?? 0) / 100);
      } else if (event.type !== "death") continue;
      else if (flightOf(this.#kinds()[event.kind]) !== undefined) this.#shotDown(event);
      else if (this.#kinds()[event.kind]?.steers) {
        this.#blast(event.x, event.z, 3.5, false);
        this.#wrecks.push({ x: event.x, z: event.z, left: WRECK_SMOKES_SECONDS, next: 0 });
      }
    }
  }

  advance(frame: Frame, damaged: readonly Structure[], seconds: number, lens: THREE.Camera): void {
    this.#particles.advance(seconds, lens);
    this.#tracers.advance(seconds);
    this.#spikes.advance(seconds);
    this.tremors.advance(seconds);
    this.#smokeWrecks(seconds);
    this.#smokeStructures(damaged, seconds);
    if (seconds > 0) this.#raiseDust(frame, seconds);
  }

  /** Something goes off inside a structure with these openings. */
  burst(holes: readonly Hole[]): void {
    for (const puff of dustFrom(holes, 1)) this.#particles.add(puff);
  }

  /** A bit of the thread behind something that flies. That of smoke is thicker. */
  trail({ x, y, z }: { x: number; y: number; z: number }, smoke: boolean): void {
    this.#particles.add({
      at: [x, y, z],
      speed: smoke ? [0.3, 0.1, 0.2] : [0, 0, 0],
      seconds: smoke ? 1.1 : 0.55,
      colour: smoke ? WHITE : HAZE,
      opacity: smoke ? 0.5 : 0.6,
      size: smoke ? 0.26 : 0.17,
      grows: smoke ? 0.5 : 0.08,
    });
  }

  /** Smoke comes down after `delay` seconds, and bursts. */
  pop(x: number, z: number, delay = 0): void {
    const at: Point = [x, this.#ground.heightAt(x, z) + 0.3, z];
    this.#particles.add({
      at,
      speed: [0, 0, 0],
      seconds: 0.09,
      colour: FLASH,
      opacity: 0.8,
      size: 1,
      grows: 9,
      glows: true,
      delay,
    });
    for (let i = 0; i < 14; i++) {
      const turn = ((i + Math.random()) / 14) * 2 * Math.PI;
      const out = POP_M * (1.5 + Math.random());
      this.#particles.add({
        at,
        speed: [Math.cos(turn) * out, 1.4 + 2 * Math.random(), Math.sin(turn) * out],
        seconds: 1.6 + Math.random(),
        colour: WHITE,
        opacity: 0.75,
        size: 0.5,
        grows: 2,
        drag: 2.6,
        delay,
      });
    }
  }

  #shot(
    event: BattleEvent & { type: "shot" },
    { muzzle, flash, tracer, splash }: GunLook,
    delay: number,
  ): void {
    const { x, z, toX, toZ, hit } = event;
    const from = this.#muzzle(event, muzzle);
    const seen = event.entity >= 0;
    // Inside a structure the ground is as high as its roof.
    const ground = this.#floorAt(toX, toZ) ?? this.#ground.heightAt(toX, toZ);
    const slit = this.#slitAt(toX, toZ);
    const aloft = this.#upAt(event);
    const body = slit ?? aloft ?? Math.max(ground + 1, this.#lip(toX, toZ, x, z));
    const to: Point = [toX, hit || event.high || slit !== undefined ? body : ground, toZ];
    this.#tracers.add(from, to, tracer.speed, tracer.width, tracer.colour, delay);
    if (seen) this.#flash(from, flash, delay);
    if (seen && flash > 2) this.#puffs(from, 5, 1.2, DUST, 1.6, delay);
    if (hit || event.high || splash === 0) return;
    const later = delay + Math.hypot(toX - x, toZ - z) / tracer.speed;
    this.#particles.add({
      at: [toX, slit === undefined ? ground + 0.1 : slit + around(0.5), toZ],
      speed: [around(0.5), 2.2 * splash + Math.random(), around(0.5)],
      seconds: 0.55 + 0.5 * Math.random(),
      colour: DUST,
      opacity: 0.55,
      size: 0.35 * splash,
      grows: 1.8 * splash,
      drag: 3,
      delay: later,
    });
  }

  /** How high a shot goes at somebody who flies. */
  #upAt({ toX, toZ, hit, high = false }: BattleEvent & { type: "shot" }): number | undefined {
    if (hit) return this.#aloftAt(toX, toZ, high);
    return high ? this.#ground.bridged(toX, toZ) + SOARS_M + around(GOES_BY_M) : undefined;
  }

  /** Nothing burns, so there is only dust where it leaves, and bits of bone where it hits. */
  #spike(
    event: BattleEvent & { type: "shot" },
    weapon: string | undefined,
    { long, varies, thick, high, after }: BoneLook,
    spread: number,
  ): void {
    const { x, z, toX, toZ, hit, structure } = event;
    const height = structure === undefined ? undefined : this.#gunHeight(structure);
    const size = 1 + varies * (2 * Math.random() - 1);
    const ground = this.#ground.heightAt(toX, toZ);
    const to: Point = [toX, this.#upAt(event) ?? (hit ? ground + 1 : ground), toZ];
    const fork = after > 0 ? this.#muzzleOf(event.entity) : undefined;
    // What is seen in a fork leaves it on time, and with its tip that far ahead.
    const delay = after || spread;
    const from: Point = fork
      ? fork
          .addScaledVector(
            way
              .set(...to)
              .sub(fork)
              .normalize(),
            long,
          )
          .toArray()
      : [x, height ?? this.#ground.heightAt(x, z) + high, z];
    const speed = speedOf(weapon);
    this.#spikes.add(from, to, { long: long * size, thick: thick * size }, speed, hit, delay);
    this.#tracers.add(from, to, speed, 0.8 * thick, BONE, delay);
    if (height !== undefined) this.#puffs(from, 2, 0.8, WHITE, 0.6, delay);
    const lands = delay + Math.hypot(toX - from[0], toZ - from[2]) / speed;
    if (event.high && !hit) return;
    if (after > 0 && !hit) this.#puffs([toX, ground + 0.2, toZ], 5, 1.3, DUST, 1.2, lands);
    const [dx, dz] = [(toX - x) / 12, (toZ - z) / 12];
    for (let i = 0; i < 5; i++) {
      this.#particles.add({
        at: [toX, to[1] + 0.1, toZ],
        speed: [around(1.6) + dx / 4, 1.2 + 2 * Math.random(), around(1.6) + dz / 4],
        seconds: 0.4 + 0.4 * Math.random(),
        colour: hit ? (i < 3 ? BLOOD : BONE) : i < 3 ? DUST : BONE,
        opacity: 0.8,
        size: i < 3 ? 0.3 : 0.12,
        grows: i < 3 ? 0.8 : 0,
        gravity: 7,
        delay: lands,
      });
    }
  }

  /** Claws at work: what they tear up, right in front of whoever strikes. */
  #slash({ x, z, toX, toZ, hit }: BattleEvent & { type: "shot" }, delay: number): void {
    const y = this.#ground.heightAt(toX, toZ) + 0.9;
    const [dx, dz] = [toX - x, toZ - z];
    for (let i = 0; i < (hit ? 5 : 2); i++) {
      this.#particles.add({
        at: [toX + around(0.25), y + around(0.35), toZ + around(0.25)],
        speed: [dx * 0.8 + around(1.4), 1 + 1.6 * Math.random(), dz * 0.8 + around(1.4)],
        seconds: 0.35 + 0.3 * Math.random(),
        colour: hit ? BLOOD : DUST,
        opacity: hit ? 0.85 : 0.4,
        size: 0.16 + 0.14 * Math.random(),
        grows: hit ? 0.3 : 1,
        gravity: hit ? 7 : 0,
        delay,
      });
    }
  }

  /** A block of bone comes down on something, or beside it. */
  #pound({ x, y, z }: THREE.Vector3): void {
    const metal = y - this.#ground.heightAt(x, z) > 1;
    const delay = IMPACT_SECONDS;
    for (let i = 0; i < 10; i++) {
      const [angle, out] = [((i + Math.random()) / 10) * 2 * Math.PI, 3.5 + 2.5 * Math.random()];
      const [aside, along] = [Math.cos(angle), Math.sin(angle)];
      this.#particles.add({
        at: [x + 0.5 * aside, y + 0.15, z + 0.5 * along],
        speed: [aside * out, 0.8 + 1.4 * Math.random(), along * out],
        seconds: 0.9 + 0.7 * Math.random(),
        colour: DUST,
        opacity: metal ? 0.5 : 0.75,
        size: 0.6,
        grows: 2,
        drag: 3.2,
        delay,
      });
    }
    for (let i = 0; i < 16; i++) {
      const [angle, out] = [Math.random() * 2 * Math.PI, 3 + 5 * Math.random()];
      this.#particles.add({
        at: [x, y + 0.2, z],
        speed: [Math.cos(angle) * out, 3 + 4 * Math.random(), Math.sin(angle) * out],
        seconds: metal ? 0.3 + 0.35 * Math.random() : 0.8 + 0.4 * Math.random(),
        colour: metal ? EMBER : DIRT,
        opacity: 1,
        size: metal ? 0.12 : 0.16 + 0.14 * Math.random(),
        grows: 0,
        gravity: 11,
        glows: metal,
        delay,
      });
    }
  }

  /** What shakes the ground is seen even if whoever strikes is not in the picture. */
  #landings(
    { entity, toX, toZ }: BattleEvent & { type: "shot" },
    shakes: boolean,
  ): readonly THREE.Vector3[] | undefined {
    const there = () => [new THREE.Vector3(toX, this.#ground.heightAt(toX, toZ), toZ)];
    return this.#landingOf(entity) ?? (shakes ? there() : undefined);
  }

  /** Heavy feet have come down here. The puffs lie anyhow, as a ring would look like a mark. */
  tread(places: readonly THREE.Vector3[]): void {
    for (const { x, y, z } of places) {
      for (let i = 0; i < 4; i++) {
        this.#particles.add({
          at: [x + around(0.45), y + 0.1, z + around(0.45)],
          speed: [around(0.7), 0.3 + 0.4 * Math.random(), around(0.7)],
          seconds: 0.7 + 0.8 * Math.random(),
          colour: TRODDEN,
          opacity: 0.22,
          size: 0.4 + 0.4 * Math.random(),
          grows: 0.9,
          drag: 1.8,
        });
      }
    }
  }

  /** Earth leaves a shovel, or the ground where one goes in. */
  scoop(thrown: readonly { at: THREE.Vector3; way: THREE.Vector3 }[]): void {
    for (const { at, way } of thrown) {
      const fast = way.length();
      for (let i = 0; i < 6 + 6 * fast; i++) {
        const share = 0.55 + 0.6 * Math.random();
        const by = 0.22 * fast;
        const clod = i % 4 !== 3;
        this.#particles.add({
          at: [at.x + around(0.35), at.y + 0.1 + around(0.1), at.z + around(0.35)],
          speed: [
            way.x * share + around(by),
            way.y * share + around(by),
            way.z * share + around(by),
          ],
          seconds: clod ? 0.7 + 0.5 * Math.random() : 1.2 + 0.8 * Math.random(),
          colour: clod ? DIRT : DUST,
          opacity: clod ? 1 : 0.5,
          size: clod ? 0.13 + 0.3 * Math.random() ** 2 : 0.7,
          grows: clod ? 0 : 1.1,
          gravity: clod ? 9.5 : 1.5,
          drag: clod ? 0 : 1.6,
        });
      }
    }
  }

  /** The ground shakes as far as that blow reaches: dust runs out, and what lies there jumps. */
  #quake({ x, z }: THREE.Vector3, wide: number): void {
    this.tremors.add(x, z, IMPACT_SECONDS);
    const y = this.#ground.heightAt(x, z);
    for (let i = 0; i < 34; i++) {
      const [angle, out] = [((i + Math.random()) / 34) * 2 * Math.PI, wide * (2.2 + Math.random())];
      const [aside, along] = [Math.cos(angle), Math.sin(angle)];
      this.#particles.add({
        at: [x + 0.7 * aside, y + 0.25, z + 0.7 * along],
        speed: [aside * out, 0.5 + 0.9 * Math.random(), along * out],
        seconds: 1.4 + Math.random(),
        colour: SHAKEN,
        opacity: 1,
        size: 0.9 + 0.5 * Math.random(),
        grows: 1.5,
        drag: 2.7,
        delay: IMPACT_SECONDS,
      });
    }
    // Where it hit, some goes up.
    for (let i = 0; i < 9; i++) {
      this.#particles.add({
        at: [x + around(0.5), y + 0.2, z + around(0.5)],
        speed: [around(1.2), 1.6 + 2.2 * Math.random(), around(1.2)],
        seconds: 1.2 + Math.random(),
        colour: SHAKEN,
        opacity: 0.9,
        size: 0.8 + 0.5 * Math.random(),
        grows: 1.2,
        drag: 2,
        delay: IMPACT_SECONDS,
      });
    }
    for (let i = 0; i < 40; i++) {
      const [angle, away] = [Math.random() * 2 * Math.PI, wide * Math.sqrt(Math.random())];
      const [atX, atZ] = [x + Math.cos(angle) * away, z + Math.sin(angle) * away];
      this.#particles.add({
        at: [atX, this.#ground.heightAt(atX, atZ) + 0.05, atZ],
        speed: [around(0.5), 2 + 2.2 * Math.random(), around(0.5)],
        seconds: 0.5 + 0.35 * Math.random(),
        colour: DIRT,
        opacity: 1,
        size: 0.12 + 0.18 * Math.random(),
        gravity: 10,
        delay: IMPACT_SECONDS + away / 22,
      });
    }
  }

  /** A structure comes down: a burst of dirt, then dust that hangs about. More for a big one. */
  #fall(x: number, z: number, wide: number): void {
    const size = Math.max(1, wide / 9);
    // Above what is left of a big one, which would hide all but a slice of the flash.
    this.#blast(x, z, 3.2 * size, true, 3 * (size - 1));
    this.dust(x, z, Math.max(9, wide));
  }

  /** Something so wide has come down there. */
  dust(x: number, z: number, wide: number, some = SMOKE): void {
    const size = wide / 9;
    for (let i = 0; i < 26 * size ** 2; i++) {
      const [angle, out] = [Math.random() * 2 * Math.PI, 1 + 3.5 * size * Math.random()];
      const [atX, atZ] = [x + Math.cos(angle) * out, z + Math.sin(angle) * out];
      this.#particles.add({
        at: [atX, this.#ground.heightAt(atX, atZ) + 0.6, atZ],
        speed: [Math.cos(angle) * 2.6, 0.5 + 1.8 * Math.random(), Math.sin(angle) * 2.6],
        seconds: 4 + 4 * Math.random(),
        colour: i % 4 === 0 ? some : DUST,
        opacity: 0.55,
        size: 2,
        grows: 2.2,
        gravity: -0.05,
        drag: 1.6,
      });
    }
  }

  /** The worse the damage, the thicker the smoke. */
  #smokeStructures(damaged: readonly Structure[], seconds: number): void {
    this.#nextWisp -= seconds;
    if (this.#nextWisp > 0 || damaged.length === 0) return;
    this.#nextWisp = 0.2;
    for (const { x, z, health, floor } of damaged) {
      this.#particles.add({
        at: [x + around(2), floor + 2.6, z + around(1.4)],
        speed: [0.9 + around(0.3), 1.6 + Math.random(), 0.5 + around(0.3)],
        seconds: 2.6 + 1.6 * Math.random(),
        colour: SOOT,
        opacity: 0.6 - 0.007 * health,
        size: 0.8,
        grows: 1.1,
        drag: 0.3,
      });
    }
  }

  #launch(event: BattleEvent & { type: "launch" | "throw" }, look: GunLook, delay: number): void {
    const { x, z, toX, toZ, seconds } = event;
    // It can only be heard.
    if (event.entity < 0) return;
    const from = this.#muzzle(event, look.muzzle);
    this.#flash(from, look.flash, delay);
    this.#puffs(from, 4, 1.4, DUST, 1.4, delay);
    const rise = this.#ground.heightAt(toX, toZ) - from[1];
    // Thrown so that it comes down on time from well above the battle, or only dropped.
    const gravity = (look.drops ? -2 * rise : 8 * 22) / seconds ** 2;
    this.#particles.add({
      at: from,
      speed: [(toX - x) / seconds, rise / seconds + (gravity * seconds) / 2, (toZ - z) / seconds],
      seconds,
      colour: SOOT,
      opacity: 1,
      size: 0.5,
      gravity,
    });
  }

  #blast(x: number, z: number, radius: number, dirt = true, lift = 0): void {
    const y = this.#ground.heightAt(x, z) + lift;
    const add = this.#particles.add.bind(this.#particles);
    add({
      at: [x, y + 0.6, z],
      speed: [0, 0, 0],
      seconds: 0.14,
      colour: FIRE,
      opacity: 1,
      size: radius * 2.2,
      grows: radius * 6,
      glows: true,
    });
    const [thrown, colour] = dirt ? [DIRT, DUST] : [SOOT, SMOKE];
    for (let i = 0; i < 22; i++) {
      // Clods that fly out and fall back.
      const [angle, out] = [Math.random() * 2 * Math.PI, radius * (0.3 + 1.3 * Math.random())];
      add({
        at: [x, y + 0.3, z],
        speed: [Math.cos(angle) * out, 6 + Math.random() * 2.8 * radius, Math.sin(angle) * out],
        seconds: 1 + Math.random() * 0.8,
        colour: thrown,
        opacity: 1,
        size: 0.22 + 0.5 * Math.random() ** 2,
        gravity: 14,
      });
    }
    for (let i = 0; i < 14; i++) {
      // The column that goes up first.
      const up = radius * (0.6 + 4.2 * Math.random());
      add({
        at: [x + around(0.25 * radius), y + 0.4, z + around(0.25 * radius)],
        speed: [around(0.7 * radius), up, around(0.7 * radius)],
        seconds: 1.6 + 1.8 * Math.random(),
        colour: i % 3 === 0 ? colour : thrown,
        opacity: 0.92,
        size: 0.42 * radius,
        grows: 0.75 * radius,
        gravity: 0.8,
        drag: 2.4,
      });
    }
    for (let i = 0; i < 12; i++) {
      // Dust that rolls outwards and hangs about.
      const angle = ((i + Math.random()) / 12) * 2 * Math.PI;
      const out = radius * (1.1 + 0.9 * Math.random());
      add({
        at: [x, y + 0.5, z],
        speed: [Math.cos(angle) * out * 1.8, 0.6 + Math.random(), Math.sin(angle) * out * 1.8],
        seconds: 3 + 3.5 * Math.random(),
        colour,
        opacity: 0.5,
        size: 0.55 * radius,
        grows: 1.15 * radius,
        gravity: -0.05,
        drag: 2.4,
      });
    }
  }

  #flash(at: Point, size: number, delay: number): void {
    this.#particles.add({
      at,
      speed: [0, 0, 0],
      seconds: 0.06,
      colour: FLASH,
      opacity: 0.9,
      size,
      grows: size * 4,
      glows: true,
      delay,
    });
  }

  /** Scrap goes off among those who fly, and leaves a black cloud. */
  #burstAloft(x: number, z: number, radius: number): void {
    const y = this.#aloftAt(x, z, true) ?? this.#ground.bridged(x, z) + SOARS_M;
    this.#flash([x, y, z], 0.5 * radius, 0);
    this.#puffs([x, y, z], 7, 0.35 * radius, SOOT, 0.5 * radius);
    for (let i = 0; i < 18; i++) {
      const [angle, out] = [Math.random() * 2 * Math.PI, radius * (1.5 + 3 * Math.random())];
      this.#particles.add({
        at: [x, y, z],
        speed: [Math.cos(angle) * out, around(1.6 * radius), Math.sin(angle) * out],
        seconds: 0.25 + 0.2 * Math.random(),
        colour: EMBER,
        opacity: 1,
        size: 0.14,
        grows: 0,
        gravity: 6,
        glows: true,
      });
    }
  }

  /** Something breaks on a machine in the air, and it begins to fall. */
  #shotDown({ x, z, kind }: BattleEvent & { type: "death" }): void {
    const who = this.#kinds()[kind];
    const over = this.#ground.bridged(x, z) + (flightOf(who) ?? FLIES_M);
    const at: Point = [x, this.#aloftAt(x, z, isHigh(who)) ?? over, z];
    this.#flash(at, 1.1, 0);
    this.#puffs(at, 5, 1.1, SMOKE, 1.1);
    this.#puffs(at, 3, 0.7, SOOT, 0.8, 0.08);
  }

  /** Someone so high comes up out of the earth. */
  dig(x: number, z: number, tall: number): void {
    const [count, size] = [Math.round(2 * tall), 0.5 + 0.4 * tall];
    this.#puffs([x, this.#ground.heightAt(x, z) + 0.2, z], count, size, DIRT, 1 + 0.2 * tall);
  }

  /** Somebody goes into a tunnel here or comes out of it, or breaks out of the ground. */
  pass(x: number, z: number, tall: number, how: How): void {
    const y = this.#ground.heightAt(x, z);
    if (how !== "up") {
      this.#puffs([x, y + 0.2, z], Math.round(1.5 + tall), 0.5 + 0.3 * tall, DUST, 1);
      return;
    }
    this.dig(x, z, tall);
    this.tremors.add(x, z, 0, 0.25 * tall);
    this.#clods(x, y, z, 0.35 * tall, Math.round(16 * tall), 1);
  }

  /** The ground swells and shakes, and breaks open in the end. */
  heave({ x, z, part, clods, shakes, bursts }: Heave): void {
    const y = this.#ground.heightAt(x, z);
    const wide = 0.7 + 2.1 * Math.min(1, part / 0.35);
    if (shakes > 0) {
      this.tremors.add(x, z, 0, 0.55 * shakes);
      // Dust runs out from it, close to the ground.
      const count = Math.round(8 + 14 * shakes);
      for (let i = 0; i < count; i++) {
        const [angle, out] = [((i + Math.random()) / count) * 2 * Math.PI, 2.5 + 3 * shakes];
        const [aside, along] = [Math.cos(angle), Math.sin(angle)];
        this.#particles.add({
          at: [x + wide * aside, y + 0.2, z + wide * along],
          speed: [aside * out, 0.3 + 0.6 * Math.random(), along * out],
          seconds: 1 + Math.random(),
          colour: DUST,
          opacity: 0.35 + 0.3 * shakes,
          size: 0.5 + 0.4 * Math.random(),
          grows: 1.3,
          drag: 2.8,
        });
      }
    }
    if (clods > 0) this.#clods(x, y, z, wide, clods, 0.55 + 0.6 * part);
    if (!bursts) return;
    this.tremors.add(x, z, 0);
    this.#clods(x, y + 0.6, z, wide, 70, 1.35);
    this.dust(x, z, 8, DUST);
  }

  /** Earth that flies up somewhere on a round place, and some dust with it. */
  #clods(x: number, y: number, z: number, wide: number, count: number, hard: number): void {
    for (let i = 0; i < count; i++) {
      const [angle, share] = [Math.random() * 2 * Math.PI, Math.sqrt(Math.random())];
      const [aside, along] = [Math.cos(angle) * share, Math.sin(angle) * share];
      const dusty = i % 5 === 4;
      this.#particles.add({
        at: [x + wide * aside, y + 0.2, z + wide * along],
        speed: [
          (2.2 * aside + around(0.8)) * hard,
          (dusty ? 1.4 : 3 + 4 * Math.random()) * hard,
          (2.2 * along + around(0.8)) * hard,
        ],
        seconds: dusty ? 1.6 + Math.random() : 0.8 + 0.6 * Math.random(),
        colour: dusty ? DUST : DIRT,
        opacity: dusty ? 0.45 : 1,
        size: dusty ? 0.9 : 0.16 + 0.5 * Math.random() ** 2,
        grows: dusty ? 1.2 : 0,
        gravity: dusty ? 0.4 : 10,
        drag: dusty ? 1.4 : 0,
      });
    }
  }

  #puffs(at: Point, count: number, size: number, dust: THREE.Color, seconds: number, delay = 0) {
    for (let i = 0; i < count; i++) {
      this.#particles.add({
        at,
        speed: [around(1.6), 0.5 + Math.random(), around(1.6)],
        seconds: seconds * (0.6 + 0.8 * Math.random()),
        colour: dust,
        opacity: 0.32,
        size: 0.5 * size,
        grows: size,
        gravity: -0.2,
        drag: 2,
        delay,
      });
    }
  }

  #smokeWrecks(seconds: number): void {
    for (const wreck of this.#wrecks) {
      wreck.left -= seconds;
      wreck.next -= seconds;
      if (wreck.next > 0) continue;
      wreck.next = 0.16;
      const y = this.#ground.belowWreck(wreck.x, wreck.z) + 1.4;
      const at: Point = [wreck.x + around(0.8), y, wreck.z + around(0.8)];
      this.#particles.add({
        at,
        speed: [0.9 + around(0.4), 2.2 + Math.random(), 0.5 + around(0.4)],
        seconds: 2.8 + 1.6 * Math.random(),
        colour: SOOT,
        opacity: 0.62,
        size: 1.1,
        grows: 1.1,
        drag: 0.3,
      });
      this.#particles.add({
        at,
        speed: [0.3, 1.6, 0.2],
        seconds: 0.4,
        colour: EMBER,
        opacity: 0.7,
        size: 1.3,
        grows: -1.6,
        glows: true,
      });
    }
    const out = this.#wrecks.findIndex(({ left }) => left <= 0);
    if (out >= 0) this.#wrecks.splice(out, 1);
  }

  /** Behind vehicles on the move. */
  #raiseDust(frame: Frame, seconds: number): void {
    this.#frame++;
    const kinds = this.#kinds();
    for (let i = 0; i < frame.count; i++) {
      const kind = kinds[kindIn(frame.packed[i] ?? 0)];
      // What goes on legs raises dust with its feet.
      if (!kind?.steers || kind.movement === "legs") continue;
      const [id, x, z] = [frame.ids[i] ?? 0, frame.x[i] ?? 0, frame.z[i] ?? 0];
      const track = this.#tracks.get(id) ?? { x, z, gone: 0, seen: 0 };
      const [dx, dz] = [x - track.x, z - track.z];
      const moved = Math.hypot(dx, dz);
      track.gone += moved;
      Object.assign(track, { x, z, seen: this.#frame });
      this.#tracks.set(id, track);
      if (moved / seconds < DUSTY_SPEED || track.gone < 0.9) continue;
      track.gone = 0;
      // Behind it on its way, which is in front of it if it reverses.
      const [backX, backZ] = [-dx / moved, -dz / moved];
      const [atX, atZ] = [x + backX * 1.8 + around(0.8), z + backZ * 1.8 + around(0.8)];
      this.#particles.add({
        at: [atX, this.#ground.bridged(atX, atZ) + 0.3, atZ],
        speed: [backX + around(0.6), 0.6 + 0.4 * Math.random(), backZ + around(0.6)],
        seconds: 1.4 + 1.2 * Math.random(),
        colour: DUST,
        opacity: 0.3,
        size: 1,
        grows: 1.3,
        drag: 1,
      });
    }
    for (const [id, { seen }] of this.#tracks) if (seen !== this.#frame) this.#tracks.delete(id);
  }

  /**
   * At the end of the gun if that can be seen, or else at some height in front
   * of whoever fires. In a trench the muzzle rests on the edge.
   */
  #muzzle(
    { entity, x, z, toX, toZ }: BattleEvent & { type: "shot" | "launch" | "throw" },
    height: number,
  ): Point {
    const [dx, dz] = [toX - x, toZ - z];
    const length = Math.hypot(dx, dz) || 1;
    const lip = () => this.#lip(x, z, toX, toZ);
    const gun = this.#muzzleOf(entity);
    // What sticks out over the edge is seen, and the flash has to be there.
    if (gun) return [gun.x, gun.y > lip() - LIP_M ? gun.y : lip(), gun.z];
    const y = this.#slitAt(x, z) ?? Math.max(this.#ground.heightAt(x, z) + height, lip());
    return [x + (dx / length) * 0.7, y, z + (dz / length) * 0.7];
  }

  /** Just above the ground in front of someone. */
  #lip(x: number, z: number, toX: number, toZ: number): number {
    const [dx, dz] = [toX - x, toZ - z];
    const length = Math.hypot(dx, dz) || 1;
    return this.#ground.heightAt(x + (dx / length) * 1.3, z + (dz / length) * 1.3) + LIP_M;
  }
}

const way = new THREE.Vector3();

/** A random number between minus and plus `most`. */
function around(most: number): number {
  return (Math.random() * 2 - 1) * most;
}
