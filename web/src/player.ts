/** Turns what the player does into commands, and keeps the picture up to date. */

import { CoverPreview, centimetres } from "./cover-preview.ts";
import { CommandInput, type March } from "./input/command-input.ts";
import type { RightButton } from "./input/right-button.ts";
import { Selection } from "./input/selection.ts";
import { Overlays } from "./overlays.ts";
import { type Plans, Ranges } from "./ranges/ranges.ts";
import type { Held } from "./render/structure-view.ts";
import type { View } from "./render/view.ts";
import { Bench } from "./sight/bench.ts";
import { Ladder } from "./sight/ladder.ts";
import type { OrderName } from "./sight/orders.ts";
import { nextArmy, nextIdle, nextKind, type Progress, Roster } from "./sight/roster.ts";
import type { SimClient } from "./sim/client.ts";
import { TICKS_PER_SECOND } from "./sim/interpolator.ts";
import type { Action, UnitKind } from "./sim/module.ts";
import type { Obstacle } from "./sim/obstacle.ts";
import { decodeRoutes } from "./sim/routes.ts";
import { Order, type Snapshot } from "./sim/snapshot.ts";
import { decodeWork } from "./sim/work.ts";
import { type Caller, Structures, type Visit, visit } from "./structures.ts";
import { Trenches } from "./trenches.ts";
import { inTheWay } from "./words.ts";
import { type Place, Works } from "./works.ts";
import { type Hint, offerOf, type Work, WorksiteBadges, worksites } from "./worksites.ts";

export const PLAYER = 0;

/** What the selected engineers would do about whatever is below the mouse. */
interface Job {
  work: Work;
  percent: number;
  /** Set if it is a trench. */
  trench?: number;
  /** Who keeps everybody from doing it. */
  obstacle?: Obstacle | undefined;
}

const PLACE: Hint = { picture: "bunker", words: "Press here, and drag to where it faces" };
const NO_ROOM: Hint = { picture: "bunker", words: "It does not fit here" };

/** How often routes are asked for while something is selected. */
const ROUTES_MS = 120;
/** How often what is shown about units is brought up to date. */
const REFRESH_MS = 150;
/** The same for how far their work has come. */
const PROGRESS_MS = 500;

/** For whoever has just selected the whole army, or all of it but these. */
function aboutTrenches(count: number, left: boolean): string {
  return left
    ? `${count} in trenches left out. G takes them too`
    : `${count} of them in trenches. G leaves those out`;
}

export class Player {
  readonly selection = new Selection();
  readonly roster = new Roster();
  readonly works = new Works(PLAYER);
  /** Where our engineers have finished something since the last frame. */
  finished: readonly Place[] = [];
  /** Shows where everybody is going, not just the selected units. */
  showAllRoutes = false;
  /** Set by a tool of the developer panel that wants the left button. */
  claimed: () => boolean = () => false;
  /** Told of every order the player gives. */
  ordered: (action: Action) => void = () => {};
  /** Told when the player asks for something that cannot be done. */
  refused: () => void = () => {};
  readonly trenches: Trenches;
  readonly structures: Structures;
  readonly overlays: Overlays;
  readonly cover: CoverPreview;
  readonly ranges: Ranges;

  readonly #view: View;
  readonly #sim: SimClient;
  readonly #input: CommandInput;
  readonly #bench = new Bench({
    select: (units) => this.selection.replace(units),
    remove: (units) => this.selection.remove(units),
    centre: (units) => this.#centre(units),
    order: (order) => this.#use(order),
  });
  readonly #ladder = new Ladder({
    recall: (group, go) => {
      if (this.selection.recall(group) && go) this.#centre(this.selection.units);
    },
    nextIdle: () => this.#nextIdle(),
  });
  /** The unit that was looked for last because it had nothing to do. */
  #visited: number | undefined;
  /** What there is to say about the selection, for as long as it stays the same. */
  #note = { version: -1, words: "" };
  readonly #badges = new WorksiteBadges();
  #sites = worksites([], [], [], PLAYER);
  /** What the badges were last made from. */
  #built: readonly [Structures["all"], Trenches["plans"]] = [[], []];
  #job: Job | undefined;
  #nextRoutes = 0;
  #asking = false;
  #checked: Snapshot | undefined;
  /** The selection that is shown, and when to look at it again. */
  #listed = -1;
  #nextRefresh = 0;
  /** What the only selected unit digs or builds. */
  #work: { unit: number; progress: Progress | undefined } | undefined;
  #nextWork = 0;

  /** What belongs to the selection goes into `page`. */
  constructor(
    view: View,
    sim: SimClient,
    surface: HTMLElement,
    right: RightButton,
    page: HTMLElement,
  ) {
    page.append(this.#ladder.element, this.#bench.element);
    this.#view = view;
    this.#sim = sim;
    this.trenches = new Trenches(view, sim, surface, PLAYER, (action) => {
      this.#order(action([...this.#acting(({ digs }) => digs)]));
    });
    this.structures = new Structures(
      view,
      sim,
      surface,
      PLAYER,
      (action) => this.#order(action([...this.#acting(({ can_build }) => can_build)])),
      () => this.refused(),
    );
    this.overlays = new Overlays(view, sim, () => this.selection.units[0]);
    this.cover = new CoverPreview(view, sim, PLAYER);
    this.ranges = new Ranges(view, sim, () => this.structures.all, this.cover);
    const { tool } = this.trenches;
    this.#input = new CommandInput(
      surface,
      right,
      this.selection,
      {
        bodies: () => view.bodies(sim.playback.frame),
        groundAt: (x, y) => view.groundAt(x, y),
        groundPast: ({ x, z }, pageX, pageY) =>
          view.groundAt(pageX, pageY) ?? view.levelAt(pageX, pageY, view.heightAt(x, z)),
        onPage: (x, z) => view.onPage(x, z),
        move: (units, order) => this.#move(units, order),
        attack: (units, target, queue) => {
          const at = this.#place([target]);
          if (at) view.commands.ping(at.x, at.z, true);
          this.#order({ attack: { units, target, queue } });
        },
        visit: (units, { x, z }, queue) => {
          const structure = this.structures.at(x, z);
          if (structure) this.#visit(structure, units, queue);
          return structure !== undefined;
        },
        wallAt: (x, y) => {
          const at = this.#structureAt({ x, y }) && view.groundAt(x, y);
          return at ? view.distanceTo(at.x, at.z) : Number.POSITIVE_INFINITY;
        },
        garrisonAt: (x, y) => this.#structureAt({ x, y })?.garrison,
        stop: (units) => this.#order({ stop: { units } }),
        centre: (units) => this.#centre(units),
        claimed: () => this.claimed(),
        busy: () => this.#busy(),
        nextIdle: () => this.#nextIdle(),
        wholeArmy: () => this.#wholeArmy(),
        nextKind: (by) => {
          const kinds = this.roster.kindsOf(this.selection.units);
          this.selection.pick(nextKind(kinds, this.selection.picked, by));
        },
        planTrench: () => this.#planTrench(),
        planStructure: () => this.#planStructure(),
        confirm: (queue) => tool.confirm(queue),
        cancel: () => {
          return this.#putAway();
        },
        back: () => {
          if (tool.active) tool.back();
          else if (!this.#putAway()) {
            if (this.selection.picked === undefined) return false;
            this.selection.pick(undefined);
          }
          return true;
        },
        abandon: (x, y) => {
          const at = view.groundAt(x, y);
          const structure = at && this.structures.at(at.x, at.z);
          if (structure && !structure.finished) {
            this.#order({ abandon_structure: { structure: structure.id } });
            return;
          }
          const trench = at && this.trenches.planAt(at.x, at.z);
          if (trench !== undefined) this.#order({ abandon_trench: { trench } });
        },
      },
      PLAYER,
    );
  }

  /** For a new battle. */
  reset(): void {
    this.selection.reset();
    this.trenches.reset();
    this.structures.reset();
    this.roster.clear();
    // The first units may have come before the news that the battle has begun.
    this.#checked = undefined;
    this.works.clear();
    this.#bench.reset();
    this.#visited = undefined;
  }

  /**
   * Sends whoever is selected to a point on the map, as a right-click on the
   * ground there would. A tool that is in use stays in use.
   */
  send(at: { x: number; z: number }, queue: boolean): void {
    if (this.selection.size > 0)
      this.#move(this.selection.units, { at, towards: undefined, attack: false, queue });
  }

  /** Call once per drawn frame. */
  frame(now: number): void {
    const { newest } = this.#sim.playback;
    if (newest && newest !== this.#checked) {
      this.#checked = newest;
      this.selection.keep(new Set(newest.unitIds));
      const time = (newest.tick / TICKS_PER_SECOND) * 1000;
      this.roster.update(newest, this.#sim.info?.unit_kinds ?? [], time);
    }
    if (this.selection.version !== this.#listed) {
      this.#listed = this.selection.version;
      this.#nextRefresh = 0;
      // The last of the kind that was picked out may just have died.
      const { picked } = this.selection;
      const kinds = this.roster.kindsOf(this.selection.units);
      if (picked !== undefined && !kinds.includes(picked)) this.selection.pick(undefined);
      if (!this.#canDig()) this.trenches.tool.stop();
      if (!this.#canBuild()) this.structures.tool.stop();
      if (this.selection.size === 0) this.#input.aim(false);
    }
    if (now >= this.#nextRefresh) {
      this.#nextRefresh = now + REFRESH_MS;
      this.#refresh(now);
    }
    this.#bench.using = this.#tool;
    this.trenches.frame();
    this.structures.frame();
    this.#markStructures();
    const pointer = this.#busy() ? undefined : this.#input.pointer;
    this.#view.hovered = pointer && this.#input.hovered;
    this.#view.hoveredStructure = pointer && this.#structureAt(pointer)?.id;
    this.#view.showsAll = this.#input.asksForAll;
    this.#job = this.#jobAt(this.#input.pointer);
    this.trenches.pointedAt = this.#job?.trench;
    this.#badges.hint(this.#hint(), this.#input.pointer);
    this.#updateSites();
    this.overlays.frame(now);
    this.#preview(now);
    if (now >= this.#nextRoutes && !this.#asking) {
      this.#nextRoutes = now + ROUTES_MS;
      void this.#showRoutes();
    }
  }

  /** Shows how units are doing. */
  #refresh(now: number): void {
    const [unit, ...others] = this.selection.units;
    const order = others.length > 0 ? undefined : this.roster.units.get(unit ?? -1)?.order;
    const works = order === Order.Dig || order === Order.Build;
    if (!works || this.#work?.unit !== unit) this.#work = undefined;
    if (works && unit !== undefined && now >= this.#nextWork) {
      this.#nextWork = now + PROGRESS_MS;
      void this.#askAbout(unit);
    }
    const kinds = this.#sim.info?.unit_kinds ?? [];
    this.#bench.note = this.#note.version === this.selection.version ? this.#note.words : "";
    this.#bench.update(now, this.selection, this.roster, kinds, this.#work?.progress);
    this.#ladder.update(this.selection, this.roster, kinds, PLAYER);
  }

  async #askAbout(unit: number): Promise<void> {
    const answer = await this.#sim.call("query", { work: { unit } });
    const progress = decodeWork(answer, this.#sim.info?.unit_kinds ?? []);
    this.#work = { unit, progress };
  }

  get #tool(): OrderName | undefined {
    if (this.#input.awaiting) return this.#input.awaiting;
    if (this.trenches.tool.active) return "trench";
    return this.structures.tool.active ? "structure" : undefined;
  }

  /** What the buttons do. The one of the tool in use puts it away. */
  #use(order: OrderName): void {
    const used = this.#tool === order;
    if (order === "stop") {
      this.#order({ stop: { units: this.selection.units } });
      return;
    }
    this.#putAway();
    this.#input.aim(!used && (order === "attack" || order === "move"), order === "attack");
    if (used) return;
    if (order === "trench") this.#planTrench();
    if (order === "structure") this.#planStructure();
  }

  /** Selects the next engineers who have nothing to do, and goes there. */
  #nextIdle(): void {
    this.#visited = nextIdle(this.roster.idle(PLAYER), this.#visited);
    if (this.#visited === undefined) {
      this.refused();
      return;
    }
    this.selection.replace([this.#visited]);
    this.#centre([this.#visited]);
  }

  /** Selects everybody who fights, and the next time only who holds no trench. */
  #wholeArmy(): void {
    const army = this.roster.army(PLAYER);
    if (army.length === 0) {
      this.refused();
      return;
    }
    const holding = this.#entrenched(army);
    const next = nextArmy(this.selection.units, army, holding);
    this.selection.replace(next);
    const { version } = this.selection;
    const left = next.length < army.length;
    this.#note = { version, words: holding.size > 0 ? aboutTrenches(holding.size, left) : "" };
  }

  /** Units with at least half of their members in a trench. */
  #entrenched(units: readonly number[]): Set<number> {
    const { newest } = this.#sim.playback;
    const members = new Map(units.map((unit) => [unit, 0]));
    newest?.unitIds.forEach((unit, i) => {
      const count = members.get(unit);
      if (count === undefined) return;
      const within = this.#view.ground.isTrench(newest.xOf(i), newest.zOf(i));
      members.set(unit, count + (within ? 1 : -1));
    });
    return new Set(units.filter((unit) => (members.get(unit) ?? -1) >= 0));
  }

  #planTrench(): void {
    this.#putAway();
    if (this.#canDig()) this.trenches.tool.start();
    else this.refused();
  }

  #planStructure(): void {
    this.#putAway();
    if (this.#canBuild()) this.structures.tool.start();
    else this.refused();
  }

  /** Puts the tool in use away. Returns false if there is none. */
  #putAway(): boolean {
    const [trench, structure] = [this.trenches.tool, this.structures.tool];
    const active = trench.active || structure.active;
    if (trench.active) trench.stop();
    if (structure.active) structure.stop();
    return active;
  }

  #canDig(): boolean {
    return this.#acting(({ digs }) => digs).size > 0;
  }

  #canBuild(): boolean {
    return this.#acting(({ can_build }) => can_build).size > 0;
  }

  /** The structure under a point on the page. */
  #structureAt({ x, y }: { x: number; y: number }): Held | undefined {
    const at = this.#view.groundAt(x, y);
    return at && this.structures.at(at.x, at.z);
  }

  #visitors(structure: Held, units: readonly number[]): Visit {
    const builders = this.#selected(({ can_build }) => can_build);
    const guests = this.#selected(({ can_garrison }) => can_garrison);
    const callers = units.map((unit): Caller => {
      const at = this.#place([unit]) ?? structure;
      const distance = Math.hypot(at.x - structure.x, at.z - structure.z);
      return { unit, distance, builds: builders.has(unit), enters: guests.has(unit) };
    });
    return visit(structure, callers, PLAYER);
  }

  #visit(structure: Held, units: readonly number[], queue: boolean): void {
    const { attack, build, enter, move } = this.#visitors(structure, units);
    const { id, garrison, x, z } = structure;
    this.#view.commands.ping(x, z, attack.length > 0);
    if (attack.length > 0 && garrison !== undefined) {
      this.#order({ attack: { units: attack, target: garrison, queue } });
    }
    if (build.length > 0) this.#order({ resume_building: { units: build, structure: id, queue } });
    if (enter.length > 0) this.#order({ enter: { units: enter, structure: id, queue } });
    if (move.length > 0) {
      this.#order({
        move: { units: move, to_cm: centimetres({ x, z }), queue },
      });
    }
  }

  /** What a click where the mouse is would do, if that needs saying. */
  #hint(): Hint | undefined {
    const { active, ghost } = this.structures.tool;
    const say = (obstacle: Obstacle) => inTheWay(obstacle, this.#sim.info?.unit_kinds ?? []);
    if (active) {
      if (ghost?.obstacle) return { ...PLACE, words: say(ghost.obstacle) };
      return ghost?.fits === false ? NO_ROOM : PLACE;
    }
    if (!this.#job) return undefined;
    const { work, percent, obstacle } = this.#job;
    return offerOf(work, percent, obstacle && say(obstacle));
  }

  /** What a right-click at a point on the page would set selected engineers to. */
  #jobAt(pointer: { x: number; y: number } | undefined): Job | undefined {
    if (!pointer || this.#busy() || this.selection.size === 0) return undefined;
    // An enemy who stands there would be attacked instead.
    if (this.#view.hovered !== undefined && this.#ownerOf(this.#view.hovered) !== PLAYER) {
      return undefined;
    }
    const structure = this.#structureAt(pointer);
    if (structure) {
      const { build } = this.#visitors(structure, this.selection.units);
      const work = structure.finished ? "repair" : "build";
      const { health: percent, obstacle } = structure;
      return build.length > 0 ? { work, percent, obstacle } : undefined;
    }
    const at = this.#view.groundAt(pointer.x, pointer.y);
    const trench = at && this.trenches.planAt(at.x, at.z);
    const plan = this.trenches.plans.find(({ id }) => id === trench);
    if (!plan || this.#diggers().size === 0) return undefined;
    return { work: "dig", percent: plan.percent, trench: plan.id };
  }

  #ownerOf(unit: number): number | undefined {
    const { newest } = this.#sim.playback;
    const member = newest?.unitIds.indexOf(unit) ?? -1;
    return member < 0 ? undefined : newest?.ownerOf(member);
  }

  /** Shows how far everything unfinished has come. */
  #updateSites(): void {
    const [structures, trenches] = [this.structures.all, this.trenches.plans];
    this.finished = [];
    if (structures !== this.#built[0] || trenches !== this.#built[1]) {
      this.#built = [structures, trenches];
      this.finished = [...this.works.trenches(trenches), ...this.works.structures(structures)];
      this.#sites = worksites(structures, this.#sim.info?.structures ?? [], trenches, PLAYER);
      this.#badges.update(this.#sites);
    }
    this.#badges.place(this.#sites, (x, z, up) => this.#view.onPage(x, z, up));
  }

  /** Outlines what a click would send the selected units to, or select. */
  #markStructures(): void {
    const { pointer } = this.#input;
    const { tool } = this.structures;
    const idle = pointer && !this.#busy();
    const under = idle ? this.#structureAt(pointer) : undefined;
    let useful = under?.holder === PLAYER;
    if (under && !useful && this.selection.size > 0) {
      const { attack, build, enter } = this.#visitors(under, this.selection.units);
      useful = attack.length + build.length + enter.length > 0;
    }
    const ghost = tool.ghost && { kind: 0, ...tool.ghost };
    const attacked = this.#view.commands.targets.units;
    this.#view.structures.mark(this.selection, attacked, useful ? under?.id : undefined, ghost);
  }

  /** Whether the mouse is in use for something other than orders. */
  #busy(): boolean {
    return this.trenches.tool.active || this.structures.tool.active || this.claimed();
  }

  /** Selected units that can dig. */
  #diggers(): Set<number> {
    return this.#selected(({ digs }) => digs);
  }

  /** Selected units of some kinds. */
  #selected(wanted: (kind: UnitKind) => boolean): Set<number> {
    const { newest } = this.#sim.playback;
    const kinds = this.#sim.info?.unit_kinds ?? [];
    const units = new Set<number>();
    newest?.unitIds.forEach((unit, i) => {
      const kind = kinds[newest.kindOf(i)];
      if (kind && this.selection.has(unit) && wanted(kind)) units.add(unit);
    });
    return units;
  }

  /** The same, but only of the kind that is picked out. Buttons and tools are for these. */
  #acting(wanted: (kind: UnitKind) => boolean): Set<number> {
    const { picked } = this.selection;
    const only = picked === undefined ? undefined : this.#sim.info?.unit_kinds[picked];
    return this.#selected((kind) => (!only || kind === only) && wanted(kind));
  }

  /**
   * Soldiers show what they would find where the mouse is. While an order is
   * drawn with it, everyone shows where they would stand, and while one is
   * aimed how far they could shoot from there.
   */
  #preview(now: number): void {
    const { pointer, march, asksRange } = this.#input;
    const busy = this.#busy() || this.selection.size === 0;
    const aims = !busy && this.#input.aims(now);
    const on = pointer && !busy ? this.#view.groundAt(pointer.x, pointer.y) : undefined;
    const structure = on && this.structures.at(on.x, on.z);
    const at = structure ? undefined : on;
    // Those who would dig there do not look for cover.
    const digs = this.#job?.trench === undefined ? new Set<number>() : this.#diggers();
    const everyone = march !== undefined || aims;
    const shown = this.#selected(({ uses_cover }) => everyone || uses_cover);
    const units = at ? [...shown].filter((unit) => !digs.has(unit)) : [];
    this.#view.commands.march = units.length > 0 ? march : undefined;
    this.cover.frame(now, units, march ?? (at && { at }));

    // An enemy who stands there would be attacked from wherever that works.
    const { hovered } = this.#view;
    const goes = aims && (hovered === undefined || this.#ownerOf(hovered) === PLAYER);
    this.ranges.frame((unit) => this.selection.has(unit), {
      asked: asksRange,
      aims,
      to: goes && at ? { at: march?.at ?? at, towards: march?.towards } : undefined,
      enters: goes && structure ? this.#guestOf(structure) : this.#newHome(),
      // While a direction is drawn, the mouse is not where anything is to happen.
      point: on && pointer && !march && !this.#job ? { on, page: pointer } : undefined,
    });
  }

  /** The unit that an order would send into a structure. */
  #guestOf(structure: Held): Plans["enters"] {
    const [unit] = this.#visitors(structure, this.selection.units).enter;
    return unit === undefined ? undefined : { unit, structure };
  }

  /** What is about to be built, as if those who build it went in. */
  #newHome(): Plans["enters"] {
    const { ghost } = this.structures.tool;
    if (!ghost?.fits) return undefined;
    const [unit] = this.#selected(({ can_build, can_garrison }) => can_build && can_garrison);
    return unit === undefined ? undefined : { unit, structure: { kind: 0, ...ghost } };
  }

  /** Those who dig go on with an unfinished trench if there is one. */
  #move(units: number[], { at, towards, attack, queue }: March): void {
    this.#view.commands.ping(at.x, at.z, attack);
    const to_cm = centimetres(at);
    const way = towards && { towards_cm: centimetres(towards) };
    const trench = this.trenches.planAt(at.x, at.z);
    const digs = trench === undefined ? new Set<number>() : this.#diggers();
    const others = units.filter((unit) => !digs.has(unit));
    if (others.length > 0) {
      this.#order({ move: { units: others, to_cm, queue, attack, ...way } });
    }
    if (trench !== undefined && digs.size > 0) {
      this.#order({ resume_digging: { units: [...digs], trench, queue } });
    }
  }

  #order(action: Action): void {
    this.ordered(action);
    this.works.ordered(action);
    void this.#sim.call("command", { player: PLAYER, action });
    this.#nextRoutes = 0;
  }

  async #showRoutes(): Promise<void> {
    const { newest } = this.#sim.playback;
    const all = this.showAllRoutes;
    // Read before waiting: the snapshot goes back to the worker once it is old.
    const owners = new Map<number, number>();
    if (all)
      newest?.unitIds.forEach((unit, i) => {
        owners.set(unit, newest.ownerOf(i));
      });
    const units = all ? [...owners.keys()] : this.selection.units;
    if (units.length === 0) {
      this.#view.commands.showRoutes([]);
      return;
    }
    this.#asking = true;
    try {
      const routes = decodeRoutes(await this.#sim.call("query", { routes: { units } }));
      this.#view.commands.showRoutes(routes, all ? (unit) => owners.get(unit) ?? 0 : undefined);
    } finally {
      this.#asking = false;
    }
  }

  #centre(units: readonly number[]): void {
    const at = this.#place(units);
    if (at) this.#view.rig.glide(at.x, at.z);
  }

  /** The middle of some units, as they are on the screen. */
  #place(units: readonly number[]): { x: number; z: number } | undefined {
    const { frame } = this.#sim.playback;
    let [x, z, count] = [0, 0, 0];
    for (let i = 0; i < frame.count; i++) {
      if (!units.includes(frame.unitIds[i] ?? -1)) continue;
      x += frame.x[i] ?? 0;
      z += frame.z[i] ?? 0;
      count++;
    }
    return count > 0 ? { x: x / count, z: z / count } : undefined;
  }
}
