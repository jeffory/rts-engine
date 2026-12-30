/** Puts the scene together and draws one frame at a time. */

import * as THREE from "three";
import type { Body } from "../input/pick-units.ts";
import type { Selection } from "../input/selection.ts";
import type { Frame } from "../sim/interpolator.ts";
import type { BattleInfo } from "../sim/module.ts";
import {
  type BattleEvent,
  isFired,
  isInside,
  isWorking,
  kindIn,
  ownerIn,
  ownKindIn,
  Thrown,
} from "../sim/snapshot.ts";
import { type Area, TerrainField } from "../terrain/field.ts";
import { pickGround } from "../terrain/pick.ts";
import { Alarms } from "./alarms.ts";
import { FLIES_M, flownOver, isAloft } from "./aloft.ts";
import { Atmosphere, SUN_DIRECTION } from "./atmosphere.ts";
import { isBrood } from "./brood-model.ts";
import { type CameraDrive, CameraRig } from "./camera.ts";
import { CommandView } from "./command-view.ts";
import { DangerMarks } from "./danger.ts";
import { Effects } from "./effects.ts";
import { FireMarks } from "./fire-marks.ts";
import { footprint } from "./footprint.ts";
import { GunView } from "./gun-view.ts";
import { HealthBars } from "./health-bars.ts";
import { Indoors } from "./indoors.ts";
import { MineView } from "./mine-view.ts";
import { MovingBuildings } from "./moving-buildings.ts";
import { type Digger, Openings } from "./openings.ts";
import { OverlayView } from "./overlay-view.ts";
import { PointMarks } from "./point-marks.ts";
import { RefugeMarks } from "./refuge-marks.ts";
import { rimAt } from "./rings.ts";
import { SmokeView } from "./smoke-view.ts";
import { StructureView } from "./structure-view.ts";
import { TerrainView } from "./terrain-view.ts";
import { ThingsView } from "./things.ts";
import { ThrowMarks } from "./throw-marks.ts";
import { type Surroundings, ThrownThings } from "./thrown.ts";
import { TrenchMarks } from "./trench-marks.ts";
import { UnitView } from "./unit-view.ts";
import { WeakHits } from "./weak-hits.ts";

/** The camera never gets closer to the ground than this. */
const CLEARANCE_M = 2.5;
/** Whatever is thrown into something as deep as this has to come over its edge. */
const DEEP_M = 0.8;

export class View {
  readonly rig = new CameraRig();
  readonly terrain = new TerrainView();
  readonly units: UnitView;
  readonly commands: CommandView;
  readonly points: PointMarks;
  /** Where shells land that are fired at a place, and where they would after a click. */
  readonly firing: FireMarks;
  readonly aiming: FireMarks;
  readonly trenches: TrenchMarks;
  readonly mines: MineView;
  readonly structures: StructureView;
  /** Those of the swarm. */
  readonly moving: MovingBuildings;
  readonly openings = new Openings();
  /** Hears when somebody digs out of the ground where there is no tunnel mouth. */
  brokenOut: ((x: number, z: number) => void) | undefined;
  /** Fights in there, and what lies about in there. */
  readonly indoors: Indoors;
  readonly things: ThingsView;
  /** What is thrown by hand, and which of it is a danger to us. */
  readonly thrown: ThrownThings;
  readonly danger: DangerMarks;
  readonly effects: Effects;
  /** Smoke that blocks the view. */
  readonly smoke: SmokeView;
  /** What a click would throw where. */
  readonly throwPlan: ThrowMarks;
  /** Where units fall back to. */
  readonly refuge: RefugeMarks;
  readonly weakHits: WeakHits;
  readonly alarms: Alarms;
  readonly overlays: OverlayView;
  readonly atmosphere: Atmosphere;
  readonly health: HealthBars;
  readonly guns: GunView;
  /** The unit under the mouse, which shows its health like selected ones. */
  hovered: number | undefined;
  /** The same for a structure. */
  hoveredStructure: number | undefined;
  /** Everybody shows it. */
  showsAll = false;
  readonly ground = new TerrainField();

  readonly #info: () => BattleInfo | undefined;
  readonly #player: number;
  readonly #renderer: THREE.WebGLRenderer;
  readonly #scene = new THREE.Scene();
  readonly #lens = new THREE.PerspectiveCamera(34, 1, 1, 900);
  readonly #target = new THREE.Vector3();
  readonly #ray = new THREE.Raycaster();
  readonly #throwing: Surroundings = {
    handOf: (entity) => this.units.hand(entity),
    slitAt: (x, z) => this.structures.slitAt(x, z),
    trail: (at, smoke) => this.effects.trail(at, smoke),
    pops: ({ x, z }) => this.effects.pop(x, z),
  };
  readonly #blastOf = (weapon: number) => (this.#info()?.weapons[weapon]?.blast_cm ?? 0) / 100;
  /** Where the picture is on the page. Asking the page for it can take a millisecond. */
  #box = { left: 0, top: 0, width: 1, height: 1 };

  constructor(container: HTMLElement, info: () => BattleInfo | undefined, player: number) {
    [this.#info, this.#player] = [info, player];
    const kinds = () => info()?.unit_kinds ?? [];
    const weapons = () => info()?.weapons ?? [];
    const structures = () => info()?.structures ?? [];
    this.#renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    container.append(this.#renderer.domElement);
    this.atmosphere = new Atmosphere(this.#scene, this.#renderer);
    this.units = new UnitView(kinds, weapons, this.terrain, player);
    this.effects = new Effects(
      this.ground,
      SUN_DIRECTION,
      this.terrain.smoke,
      kinds,
      weapons,
      structures,
      (x, z) => this.structures.slitAt(x, z),
      (x, z) => this.indoors.floorAt(x, z),
      (entity) => this.units.muzzle(entity),
      (entity) => this.units.landing(entity, this.ground),
      (structure) => this.structures.gunHeight(structure),
      (x, z) => this.units.aloftAt(x, z),
    );
    const radiusOf = (kind: number) => (kinds()[kind]?.radius_cm ?? 0) / 100;
    this.weakHits = new WeakHits(this.ground, radiusOf);
    this.alarms = new Alarms(this.ground);
    this.overlays = new OverlayView(this.ground);
    this.smoke = new SmokeView(this.terrain.smoke, this.ground, kinds);
    this.throwPlan = new ThrowMarks(this.ground);
    this.danger = new DangerMarks(this.ground, player);
    this.refuge = new RefugeMarks(this.ground);
    this.commands = new CommandView(this.ground, kinds, this.terrain.wood);
    this.points = new PointMarks(this.ground);
    this.firing = new FireMarks(this.ground);
    this.aiming = new FireMarks(this.ground);
    this.trenches = new TrenchMarks(this.ground);
    this.health = new HealthBars(this.ground, kinds, structures, player);
    this.guns = new GunView(this.ground, player);
    const { wood, soil, rooms, seen } = this.terrain;
    this.things = new ThingsView(seen);
    this.moving = new MovingBuildings(this.ground, soil, seen);
    this.mines = new MineView(this.ground, wood);
    this.thrown = new ThrownThings(seen);
    this.structures = new StructureView(
      ...([this.ground, structures, wood, soil, this.things, rooms, this.moving] as const),
    );
    this.moving.onLanding = (x, z, wide) => {
      if (this.sees(x, z)) this.effects.dust(x, z, wide);
    };
    this.indoors = new Indoors(this.structures, structures, player);
    this.units.indoors = this.indoors;
    this.units.emergesAt = (x, z, tall) => {
      const from = this.moving.arrived(x, z, player);
      // Only the swarm comes out of the earth.
      if (!from || !isBrood(from)) return false;
      this.effects.dig(x, z, tall);
      return true;
    };
    this.units.mouths = () => this.structures.mouths;
    this.units.passages.onPass = (x, z, tall, how) => {
      this.effects.pass(x, z, tall, how);
      if (how === "up") this.brokenOut?.(x, z);
    };
    this.moving.below = this.openings.below;
    this.units.walls = () => this.structures.walls;
    this.units.sites = () => this.structures.sites;
    this.#scene.add(
      this.terrain.object,
      this.terrain.rebuilt,
      this.units.object,
      this.structures.object,
      this.moving.object,
      this.things.object,
      this.thrown.object,
      this.trenches.object,
      this.mines.object,
      this.overlays.object,
      this.commands.object,
      this.refuge.object,
      this.points.object,
      this.firing.object,
      this.aiming.object,
      this.weakHits.object,
      this.alarms.object,
      this.effects.object,
      this.smoke.object,
      this.throwPlan.object,
      this.danger.object,
      this.health.object,
      this.guns.object,
    );
    new ResizeObserver(() => this.#resize(container)).observe(container);
    this.#resize(container);
  }

  /** Triangles and draw calls of the last frame, shadows included. */
  get cost(): { triangles: number; calls: number; geometries: number; programs: number } {
    const { render, memory, programs } = this.#renderer.info;
    return {
      triangles: render.triangles,
      calls: render.calls,
      geometries: memory.geometries,
      programs: programs?.length ?? 0,
    };
  }

  /** How far the picture reaches to one side, per metre of depth. */
  get spread(): number {
    return Math.tan(THREE.MathUtils.degToRad(this.#lens.fov / 2)) * this.#lens.aspect;
  }

  /** For a new battle. */
  setMap(size: number): void {
    this.rig.setMap(size);
    this.terrain.ranges.setMap(size);
    this.smoke.setMap(size);
    this.units.clear();
    this.indoors.clear();
    this.thrown.clear();
    this.structures.clear();
    this.effects.clear();
    this.openings.clear();
    this.weakHits.clear();
    this.alarms.clear();
  }

  /** Takes the buffer over. Returns the parts of the ground that changed. */
  updateTerrain(patch: ArrayBuffer): Area[] {
    const areas = this.ground.apply(patch);
    this.smoke.changed(areas);
    this.terrain.update(patch);
    return areas;
  }

  /** The point on the ground under a point on the page. */
  groundAt(clientX: number, clientY: number): { x: number; z: number } | undefined {
    const { origin, direction } = this.#rayAt(clientX, clientY);
    return pickGround(this.ground, origin.toArray(), direction.toArray());
  }

  heightAt(x: number, z: number): number {
    return this.ground.heightAt(x, z);
  }

  /** The same as `groundAt` for level ground of some height. */
  levelAt(clientX: number, clientY: number, height: number): { x: number; z: number } | undefined {
    const { origin, direction } = this.#rayAt(clientX, clientY);
    if (direction.y > -0.01) return undefined;
    const reach = (height - origin.y) / direction.y;
    return { x: origin.x + direction.x * reach, z: origin.z + direction.z * reach };
  }

  #rayAt(clientX: number, clientY: number): THREE.Ray {
    const box = this.#box;
    const x = ((clientX - box.left) / box.width) * 2 - 1;
    const y = 1 - ((clientY - box.top) / box.height) * 2;
    this.#ray.setFromCamera(new THREE.Vector2(x, y), this.#lens);
    return this.#ray.ray;
  }

  /** For tests: metres inside of smoke, how much of it is left, and who shows through. */
  readSmoke(x: number, z: number): { inside: number; wisps: number; open: number } {
    const [inside, wisps, open] = this.smoke.read(this.#renderer, x, z);
    return { inside, wisps, open };
  }

  /** From the camera to a point on the ground. */
  distanceTo(x: number, z: number): number {
    return this.#lens.position.distanceTo(new THREE.Vector3(x, this.ground.heightAt(x, z), z));
  }

  /** Writes the x and z of what the corners of the screen show, clockwise from the top left. */
  footprint(out: Float32Array): void {
    footprint(this.#lens, this.rig.groundHeight, out);
  }

  /** Where a point `up` metres above the ground is on the page, if it is in front of us. */
  onPage(x: number, z: number, up = 0): { x: number; y: number } | undefined {
    const { width, height, left, top } = this.#box;
    const point = new THREE.Vector3(x, this.ground.heightAt(x, z) + up, z).project(this.#lens);
    if (point.z > 1) return undefined;
    return { x: left + ((point.x + 1) / 2) * width, y: top + ((1 - point.y) / 2) * height };
  }

  /** Whether the player can see a place now. A strip along the edges does not count. */
  sees(x: number, z: number): boolean {
    const at = this.onPage(x, z);
    if (!at) return false;
    const [across, down] = [at.x / innerWidth, at.y / innerHeight];
    return across > 0.02 && across < 0.98 && down > 0.02 && down < 0.94;
  }

  /** Whether a building of one of these kinds is coming down where one can see it. */
  falls(kinds: readonly string[]): boolean {
    return this.moving.falling.some(({ kind, x, z }) => kinds.includes(kind) && this.sees(x, z));
  }

  /** Everyone as they appear on the page now, for selecting. */
  bodies(frame: Frame): Body[] {
    const { width, height, left, top } = this.#box;
    const kinds = this.#info()?.unit_kinds ?? [];
    const point = new THREE.Vector3();
    const perMetre = height / (2 * Math.tan(THREE.MathUtils.degToRad(this.#lens.fov / 2)));
    const bodies: Body[] = [];
    for (let i = 0; i < frame.count; i++) {
      const [x, z] = [frame.x[i] ?? 0, frame.z[i] ?? 0];
      const packed = frame.packed[i] ?? 0;
      const kind = kinds[ownKindIn(packed)];
      // Nobody can point at those who are in a tunnel.
      if (kind?.uses_tunnels && isInside(packed)) continue;
      const radius = kind?.radius_cm ?? 40;
      const wide = radius > 100;
      const drawn = this.units.whereDrawn(frame.ids[i] ?? -1);
      const y = wide ? this.ground.bridged(x, z) : this.ground.heightAt(x, z);
      const high = isAloft(kind) ? flownOver(this.ground, x, z) + FLIES_M : (drawn?.y ?? y) + 1;
      point.set(drawn?.x ?? x, high, drawn?.z ?? z);
      const distance = point.distanceTo(this.#lens.position);
      point.project(this.#lens);
      if (point.z > 1) continue;
      bodies.push({
        unit: frame.unitIds[i] ?? 0,
        kind: kindIn(packed),
        owner: ownerIn(packed),
        x: left + ((point.x + 1) / 2) * width,
        y: top + ((1 - point.y) / 2) * height,
        distance,
        radius: ((radius / 100) * 1.3 * perMetre) / distance,
      });
    }
    return bodies;
  }

  /**
   * `events` have just happened. `seconds` is real time, for the camera, and
   * `elapsed` that of the battle.
   */
  render(
    frame: Frame,
    events: readonly BattleEvent[],
    selection: Selection,
    seconds: number,
    elapsed: number,
    drive: CameraDrive,
  ): void {
    this.rig.advance(seconds, drive, (x, z) => this.ground.heightAt(x, z));
    this.terrain.advance(seconds, elapsed);
    this.#aim();
    this.smoke.update(frame, elapsed, this.#lens);
    this.structures.collapse(events);
    this.openings.advance(this.structures.digs, this.#diggers(frame), elapsed);
    this.moving.advance(elapsed, this.#lens);
    this.terrain.makeWay(this.moving.holes);
    this.indoors.update(frame, events, elapsed);
    this.#beginThrows(events, frame);
    this.units.show(events, (x, z) => this.structures.slitAt(x, z) !== undefined);
    this.units.update(frame, elapsed, this.ground, this.#lens, seconds);
    this.thrown.advance(elapsed, this.#throwing);
    this.danger.update(this.thrown.all, frame, this.#blastOf);
    // New smoke starts now, however long the last frame took.
    this.effects.advance(frame, this.structures.damaged, elapsed, this.#lens);
    this.effects.show(events);
    this.effects.tread(this.units.trodden);
    this.effects.scoop(this.units.scooped);
    for (const heave of this.openings.heaves) this.effects.heave(heave);
    this.weakHits.update(frame, events, elapsed);
    this.alarms.update(frame, events, elapsed);
    this.commands.update(frame, selection, seconds, this.units.whereDrawn);
    const { width, height } = this.#box;
    // A structure and whoever is inside show their health together.
    const structures = this.structures.finished.filter(
      ({ id, garrison }) =>
        this.showsAll || id === this.hoveredStructure || selection.has(garrison ?? -1),
    );
    const inside = new Set(structures.map(({ garrison }) => garrison));
    const [size, ratio] = [{ width, height }, this.#renderer.getPixelRatio()];
    const { whereDrawn } = this.units;
    this.health.update(
      frame,
      {
        has: (unit) =>
          this.showsAll || selection.has(unit) || unit === this.hovered || inside.has(unit),
        groupsOf: (unit) => selection.groupsOf(unit),
        structures,
      },
      this.#lens,
      size,
      ratio,
      whereDrawn,
    );
    this.guns.update(frame, this.#lens, size, ratio, whereDrawn);
    this.terrain.ranges.draw(this.#renderer);
    this.smoke.draw(this.#renderer);
    this.#renderer.render(this.#scene, this.#lens);
  }

  /** Those who dig a tunnel, and do so above the ground. */
  #diggers(frame: Frame): Digger[] {
    if (this.structures.digs.length === 0) return [];
    const kinds = this.#info()?.unit_kinds ?? [];
    const diggers: Digger[] = [];
    for (let i = 0; i < frame.count; i++) {
      const packed = frame.packed[i] ?? 0;
      if (!isWorking(packed) || !kinds[ownKindIn(packed)]?.digs_tunnels) continue;
      diggers.push({ owner: ownerIn(packed), x: frame.x[i] ?? 0, z: frame.z[i] ?? 0 });
    }
    return diggers;
  }

  /** Somebody throws something by hand. Dust comes out where one has gone off inside. */
  #beginThrows(events: readonly BattleEvent[], frame: Frame): void {
    for (const event of events) {
      if (event.type === "burst") this.effects.burst(this.indoors.holes(event.structure));
      if (event.type !== "throw" || isFired(event)) continue;
      const { entity, x, z, toX, toZ, what } = event;
      const inside = what === Thrown.Inside;
      this.units.throw(entity, Math.atan2(toX - x, z - toZ), inside ? "under" : "over");
      const floor = inside ? this.indoors.floorAt(toX, toZ) : undefined;
      const y = floor ?? this.ground.heightAt(toX, toZ);
      const by = entity < 0 ? -1 : frame.ids.subarray(0, frame.count).indexOf(entity);
      const own = by >= 0 && ownerIn(frame.packed[by] ?? 0) === this.#player;
      const rim = inside ? y : rimAt(this.ground, toX, toZ);
      this.thrown.add(event, own, { x: toX, y, z: toZ }, rim - y > DEEP_M ? rim : y);
    }
  }

  /** What the graphics card knows about the ranges, for any point. For tests. */
  readRanges(which: "now" | "next"): (x: number, z: number) => number[] {
    return this.terrain.ranges.read(this.#renderer, which);
  }

  #aim(): void {
    const { x, z, distance, heading, pitch } = this.rig.pose;
    const [h, p] = [THREE.MathUtils.degToRad(heading), THREE.MathUtils.degToRad(pitch)];
    const flat = Math.cos(p) * distance;
    const ground = this.rig.groundHeight + this.effects.tremors.at(x, z);
    this.#target.set(x, ground, z);
    this.#lens.position.set(
      x + Math.sin(h) * flat,
      ground + Math.sin(p) * distance,
      z + Math.cos(h) * flat,
    );
    const floor = this.ground.heightAt(this.#lens.position.x, this.#lens.position.z);
    this.#lens.position.y = Math.max(this.#lens.position.y, floor + CLEARANCE_M);
    this.#lens.lookAt(this.#target);
    this.#lens.updateMatrixWorld();
    this.atmosphere.follow(this.#lens, this.#target);
  }

  #resize(container: HTMLElement): void {
    const { clientWidth: width, clientHeight: height } = container;
    if (width === 0 || height === 0) return;
    this.#renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.#renderer.setSize(width, height);
    const { left, top } = container.getBoundingClientRect();
    this.#box = { left, top, width, height };
    this.#lens.aspect = width / height;
    this.#lens.updateProjectionMatrix();
  }
}
