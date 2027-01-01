/**
 * `window.rts`, in development builds only. Browser tests and anyone at the
 * console use it. It goes through the same commands as normal play.
 */

import type { Alerts } from "./alerts.ts";
import type { Sound } from "./audio/sound.ts";
import type { Battle } from "./battle.ts";
import { scenarioNames } from "./content.ts";
import type { Overlay } from "./overlays.ts";
import type { Player } from "./player.ts";
import type { CameraPose } from "./render/camera.ts";
import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import type { Action } from "./sim/module.ts";
import { decodeRoutes } from "./sim/routes.ts";
import {
  Gun,
  gunIn,
  gunUpIn,
  healthIn,
  isCompanion,
  isInside,
  isPinned,
  isResting,
  Role,
  roleIn,
  suppressionIn,
  weaponIn,
} from "./sim/snapshot.ts";

export function createDebugApi(
  sim: SimClient,
  view: View,
  player: Player,
  battle: Battle,
  alerts: Alerts,
  sound: Sound,
) {
  /** Resolves once the newest snapshot and terrain are on screen, and what is seen of it. */
  async function rendered(): Promise<void> {
    const { units, smoke, things, moving } = view;
    await Promise.all([units.ready, smoke.ready, things.ready, moving.ready]);
    do await new Promise((done) => requestAnimationFrame(done));
    while (!sim.playback.settled || !sim.looked || !view.terrain.settled);
    view.terrain.seen.finish();
    await new Promise((done) => requestAnimationFrame(done));
  }

  return {
    scenarios: scenarioNames,
    /** Without `fog` everybody sees everything, which is for tests about other things. */
    load: (name: string, seed?: number | bigint, { fog = true } = {}) =>
      battle.start(name, seed === undefined ? undefined : BigInt(seed), fog),
    /** From the next battle on, whether the computer plays the side of the player as well. */
    watch: (on: boolean) => {
      battle.watches = on;
    },
    /** Whether the battle that was started last is the one that is shown. */
    begun: () => battle.begun,
    pause: () => sim.setPace({ paused: true }),
    resume: (speed = 1) => sim.setPace({ paused: false, speed }),
    async step(ticks = 1): Promise<number> {
      return sim.call("step", { ticks });
    },
    command: (player: number, action: Action) => sim.call("command", { player, action }),
    camera(pose: Partial<CameraPose>): CameraPose {
      view.rig.jump(pose);
      return { ...view.rig.pose };
    },
    /** Shows or hides a debug overlay, or the haze. */
    show(what: "rebuilt_chunks" | "routes" | "haze" | Overlay, on: boolean): void {
      if (what === "haze") view.atmosphere.clear = !on;
      else if (what === "routes") player.showAllRoutes = on;
      else if (what === "rebuilt_chunks") view.terrain.rebuilt.visible = on;
      else player.overlays.set(what, on);
    },
    /** Where the selected soldiers would go, as shown at the cursor now. */
    coverPreview: () => player.cover.places,
    /** How far the selected units can shoot, as shown now, and after an order. */
    ranges() {
      const { now, next, onGround, verdict } = player.ranges;
      return { onGround, now: now.count, next: next.count, verdict };
    },
    /** How far a point is outside of that, as the page works it out. */
    outside: (which: "now" | "next", x: number, z: number) => player.ranges[which].outside(x, z),
    /** The same as the graphics card has it at this moment, for any point. */
    painted(which: "now" | "next") {
      const read = view.readRanges(which);
      return (x: number, z: number) => {
        const [outside, others, close] = read(x, z);
        return { outside, others, close };
      };
    },
    /** The places that are fired at, or would be after a click, as they are marked. */
    fire: () => ({ ordered: view.firing.shown, aimed: view.aiming.shown }),
    /** Smoke as it is drawn, who has to wait for more, and where it would be after a click. */
    smoke: () => ({
      known: player.clouds.all.map((cloud) => ({ ...cloud })),
      drawn: Array.from(view.smoke.clouds, (cloud) => ({ ...cloud })),
      waits: player.smoke.waits.map((wait) => ({ ...wait })),
      plan: player.smoke.tool.plan,
    }),
    /** The same for grenades, those that are on their way or lie there, and what is marked. */
    grenades: () => ({
      waits: player.grenades.waits.map((wait) => ({ ...wait })),
      plan: player.grenades.tool.plan,
      thrown: view.thrown.all.map(({ event, own, to, ago }) => ({ ...event, own, to, ago })),
      marked: view.danger.shown.map((danger) => ({ ...danger })),
    }),
    /** What the graphics card has of it at this moment, for any point. */
    smokeAt: (x: number, z: number) => view.readSmoke(x, z),
    /** Where units fall back to, what is marked of that, and what is said above whom. */
    fallBack: () => ({
      refuge: player.back.refuge,
      rings: view.refuge.shown,
      signs: player.back.signs.shown,
      words: player.back.signs.placed,
    }),
    /** What the sign beside the mouse says, if there is one. */
    sign: () => player.sign,
    /** The order that is being drawn with the mouse, if there is one. */
    march: () => view.commands.march,
    heightAt: (x: number, z: number) => view.ground.heightAt(x, z),
    /** One of `Surface`, as the player last saw it. */
    surfaceAt: (x: number, z: number) => view.ground.surfaceAt(x, z),
    groundAt: (clientX: number, clientY: number) => view.groundAt(clientX, clientY),
    onPage: (x: number, z: number, up?: number) => view.onPage(x, z, up),
    select: (units: number[]) => player.selection.replace(units),
    selected: () => player.selection.units,
    /** Our unfinished trenches, as the page knows them. */
    trenches: () => player.trenches.plans,
    /** Those that we know of, as they are drawn. */
    mines: () => view.mines.shown,
    /** Everything built or planned, as the page knows it. */
    structures: () => player.structures.all,
    /** The buildings of the swarm as they are drawn, and how far each has grown or fallen apart. */
    buildings: () => view.moving.shown,
    /** Which mouths are opened from below, and how many are on their way in and out. */
    tunnels: () => {
      const { divers, climbing } = view.units.passages;
      return { opening: [...view.openings.below], goingIn: divers.length, climbing };
    },
    /** How many creatures are still coming up out of the ground. */
    climbing: () => view.units.climbing,
    /** What the build tool shows, if it is in use. */
    site: () => player.structures.tool.ghost,
    /** Whether the trench tool is in use. */
    planning: () => player.trenches.tool.active,
    /** What it shows on the ground. */
    planned: () => player.trenches.tool.preview,
    /** Order markers on screen at this moment. */
    pings: () => view.commands.live.length,
    /** Where the sights are on those who are to be attacked, by unit. */
    sights: () => Object.fromEntries(view.commands.targets.shown),
    /** Where the marks are round those who are guarded, by unit. */
    guarded: () => Object.fromEntries(view.commands.wards.shown),
    /** How many points of patrols are marked. */
    patrolStops: () => view.commands.patrols.shown,
    /** Where vehicles are shown to be hit where their armour is thin. */
    weakHits: () => view.weakHits.live.map((hit) => ({ ...hit })),
    /** The same for shots from out of sight. */
    alarms: () => view.alarms.live.map((alarm) => ({ ...alarm })),
    /** How well a place is seen, from 0 to 1, as it is on the screen. The edge is at a half. */
    seen: (x: number, z: number) => view.terrain.seen.at(x, z),
    /** Where enemies were before they went out of sight. */
    marks: () => sim.playback.newest?.marks ?? [],
    /** The health on show, and where it is on the page. */
    bars: () => view.health.bars,
    /** The same for structures. */
    roofs: () => view.health.roofs,
    /** Which structures one looks into, what is seen lying about in there, and grenades on their way. */
    indoors: () => ({
      open: player.structures.all.map(({ id }) => id).filter((id) => view.structures.isOpen(id)),
      furnished: view.things.shown,
      grenades: view.thrown.shown,
    }),
    /** How many guns have a ring over them. */
    guns: () => ({
      rings: view.guns.rings,
      /** Edges marked in the cover preview, and steps that gunners stand on. */
      edges: view.commands.restsShown,
      steps: view.units.steps,
    }),
    /** Where units are on the page, in pixels. */
    bodies: () => view.bodies(sim.playback.frame),
    async routes(units: number[]) {
      return decodeRoutes(await sim.call("query", { routes: { units } }));
    },
    /** What the player was told, the last one first. */
    alerts: () => alerts.log.all,
    /** What can be heard now, and how often each sound was in this battle. */
    sounds: () => sound.state,
    /** Where the dead lie. */
    fallen: () => view.units.fallen(view.ground),
    settling: () => view.units.settling,
    /** What the last frame cost to draw. */
    cost: () => view.cost,
    rendered,
    hash: () => sim.call("hash"),
    report: () => sim.call("report"),
    replay: () => sim.call("replay"),
    /** The newest state the page has received. */
    state() {
      const now = sim.playback.newest;
      const entities = Array.from({ length: now?.count ?? 0 }, (_, i) => ({
        id: now?.ids[i],
        unit: now?.unitIds[i],
        kind: sim.info?.unit_kinds[now?.kindOf(i) ?? -1]?.name,
        /** It goes along with the people of its unit, and is none of them. */
        companion: isCompanion(now?.packed[i] ?? 0),
        owner: now?.ownerOf(i),
        x: now?.xOf(i),
        z: now?.zOf(i),
        health: healthIn(now?.state[i] ?? 0),
        suppression: suppressionIn(now?.state[i] ?? 0),
        pinned: isPinned(now?.packed[i] ?? 0),
        inside: isInside(now?.packed[i] ?? 0),
        /** What it does about clearing a structure. */
        role: Object.keys(Role)[roleIn(now?.packed[i] ?? 0)],
        /** With their gun on an edge. */
        resting: isResting(now?.state[i] ?? 0),
        /** Which way it faces and which way its turret points, in degrees. */
        facing: degrees(now?.facingXOf(i), now?.facingZOf(i)),
        turret: degrees(now?.turretXOf(i), now?.turretZOf(i)),
        weapon: sim.info?.weapons[weaponIn(now?.state[i] ?? 0)]?.name,
        /** What is done about its gun, and how far it is set up, in percent. */
        gun: Object.keys(Gun)[gunIn(now?.state[i] ?? 0)],
        gunUp: Math.round(100 * gunUpIn(now?.state[i] ?? 0)),
        /** What it is seen doing. */
        doing: view.units.doing(now?.ids[i] ?? -1),
        /** Where it is drawn if that is somewhere else, and the muzzle of its gun. */
        drawn: view.units.whereDrawn(now?.ids[i] ?? -1),
        muzzle: { ...view.units.muzzle(now?.ids[i] ?? -1) },
        /** How it lies as it is drawn, if it is on tracks and in the picture. */
        rest: { ...view.units.rest(now?.ids[i] ?? -1) },
      }));
      return { tick: now?.tick ?? 0, tickMs: sim.tickMs, lookMs: sim.lookMs, entities };
    },
  };
}

/** Clockwise from north, -180 to 180. */
const degrees = (x = 0, z = 0): number => (Math.atan2(x, -z) * 180) / Math.PI;

export type DebugApi = ReturnType<typeof createDebugApi>;

declare global {
  interface Window {
    rts?: DebugApi;
  }
}
