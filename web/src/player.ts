/** Turns what the player does into commands, and keeps the picture up to date. */

import { atOnce, type Crew, putsUp } from "./buildings.ts";
import { Clouds } from "./clouds.ts";
import { CoverPreview, centimetres } from "./cover-preview.ts";
import {
  type Damaged,
  type Deed,
  type Does,
  deedsOf,
  firesAt,
  guardsAt,
  patrolsTo,
  placeIn,
  type Sent,
  type Under,
} from "./deeds.ts";
import { FallBack } from "./fall-back.ts";
import { Again } from "./input/again.ts";
import { type Aim, CommandInput, type Goal, type How } from "./input/command-input.ts";
import type { Ground } from "./input/facing.ts";
import { FireTool } from "./input/fire-tool.ts";
import type { Body } from "./input/pick-units.ts";
import type { RightButton } from "./input/right-button.ts";
import { Selection } from "./input/selection.ts";
import { laidAs, TRENCH, workOf } from "./line-works.ts";
import type { Quarters } from "./match/quarters.ts";
import { lacks, needsOf, priceOf, type Stand, waitFor } from "./match/stand.ts";
import { Outlook } from "./outlook.ts";
import { Overlays } from "./overlays.ts";
import { type Plans, Ranges } from "./ranges/ranges.ts";
import { areasOf } from "./render/fire-marks.ts";
import type { View } from "./render/view.ts";
import { Bench } from "./sight/bench.ts";
import { BuildMenu } from "./sight/build-menu.ts";
import { Ladder } from "./sight/ladder.ts";
import { canDo, type FirstBuilding, type OrderName } from "./sight/orders.ts";
import {
  aboutHolding,
  aboutWaiting,
  nextArmy,
  nextIdle,
  nextKind,
  type Progress,
  Roster,
} from "./sight/roster.ts";
import {
  fireSign,
  guardSign,
  refugeSign,
  type Sign,
  SignPost,
  signOf,
  throwSign,
  UNARMED,
} from "./signs.ts";
import type { SimClient } from "./sim/client.ts";
import { decodeFirings, type Firing } from "./sim/firing.ts";
import { TICKS_PER_SECOND } from "./sim/interpolator.ts";
import { levelsFor, ownKinds } from "./sim/kinds.ts";
import type { Action, StructureKind, UnitKind } from "./sim/module.ts";
import type { Obstacle } from "./sim/obstacle.ts";
import { decodeRoutes } from "./sim/routes.ts";
import { isWork, Order, type Snapshot } from "./sim/snapshot.ts";
import type { Structure } from "./sim/structures.ts";
import type { Load } from "./sim/throws.ts";
import { decodeWork } from "./sim/work.ts";
import { Structures } from "./structures.ts";
import { Enemies, Throwing } from "./throwing.ts";
import { Trenches } from "./trenches.ts";
import { inTheWay, one, whyNot } from "./words.ts";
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

/** By whether somebody builds it, or whether it grows without anybody. */
const PLACE: Hint = { picture: "hammer", words: "Press here, and drag to where it faces" };
const NO_ROOM: Hint = { picture: "closed", words: "It does not fit here" };
/** It hardly matters which way this one faces. */
const GROWS: Hint = { picture: "grow", words: "Click where it is to grow" };

/** What there is to build before anybody has said it. */
const NOTHING: readonly StructureKind[] = [];

/** The same list each time, as marks are laid again for another one. */
const NOBODY: readonly { x: number; z: number }[] = [];

/** How often routes are asked for while something is selected. */
const ROUTES_MS = 120;
/** How often what is shown about units is brought up to date. */
const REFRESH_MS = 150;
/** The same for how far their work has come. */
const PROGRESS_MS = 500;

/**
 * There is a way to a place if they get this close, in metres. A formation is
 * wider than that, and a rock or a wall must not make the sign flicker.
 */
const CLOSE_M = 3;

/** Shown in red. */
const FIGHTS: readonly Does[] = ["attack", "attack-move", "patrol", "raze"];

/** What some of them can do as a group. */
const GO_TOGETHER: readonly Does[] = ["move", "attack-move", "patrol", "raze"];

/** Whether it matters for them how fast the others go. */
const isGroup = ({ does, units }: Deed): boolean => GO_TOGETHER.includes(does) && units.length > 1;

/** Orders for which the player then clicks on the battlefield. */
const AIMS: readonly OrderName[] = ["move", "attack", "patrol", "guard"] satisfies Aim[];
const isAim = (order: OrderName): order is Aim => AIMS.includes(order);

function actionOf(deed: Deed, { queue, towards, together }: How): Action {
  const { units } = deed;
  switch (deed.does) {
    case "attack":
      return { attack: { units, target: deed.target, queue } };
    case "build":
    case "repair":
      return { resume_building: { units, structure: deed.structure.id, queue } };
    case "raze":
      return {
        raze: {
          units,
          structure: deed.structure.id,
          queue,
          together: together && isGroup(deed),
        },
      };
    case "enter":
    case "pass":
      return { enter: { units, structure: deed.structure.id, queue } };
    case "dig":
    case "mend":
      return { resume_digging: { units, trench: deed.trench.id, queue } };
    case "move":
    case "attack-move": {
      const way = towards && { towards_cm: centimetres(towards) };
      const attack = deed.does === "attack-move";
      const order = { units, to_cm: centimetres(deed.at), queue, attack, ...way };
      return { move: { ...order, together: together && isGroup(deed) } };
    }
    case "patrol": {
      const order = { units, to_cm: centimetres(deed.at), queue };
      return { patrol: { ...order, together: together && isGroup(deed) } };
    }
    case "fix":
      return { mend: { units, target: deed.vehicle.unit, queue } };
    case "guard":
      return { guard: { units, target: deed.target, queue } };
    case "fire-at":
      return { fire_at: { units, at_cm: centimetres(deed.at), queue } };
  }
}

export class Player {
  readonly selection = new Selection();
  readonly roster = new Roster();
  readonly works = new Works(PLAYER);
  /** Where our engineers have finished something since the last frame. */
  finished: readonly Place[] = [];
  /** Shows where everybody is going, not just the selected units. */
  showAllRoutes = false;
  /** What a click puts on the field, in the sandbox. */
  sandbox: { readonly active: boolean; stop(): void } | undefined;
  /** Told of every order the player gives. */
  ordered: (action: Action) => void = () => {};
  /** Told when the player asks for something that cannot be done. */
  refused: () => void = () => {};
  /** Told as well if that is because of the price, or because it needs something else first. */
  tooDear: (price: number) => void = () => {};
  tooEarly: (lacks: string) => void = () => {};
  /** Told when Escape is pressed and there is nothing to put away. */
  nothingLeft: () => void = () => {};
  readonly trenches: Trenches;
  readonly structures: Structures;
  readonly fire: FireTool;
  readonly smoke: Throwing;
  readonly grenades: Throwing;
  readonly clouds: Clouds;
  readonly back: FallBack;
  readonly overlays: Overlays;
  readonly cover: CoverPreview;
  readonly ranges: Ranges;
  /** Only in a match: the building that is chosen, and how it stands. */
  quarters: Quarters | undefined;
  stand: Stand | undefined;

  readonly #view: View;
  readonly #sim: SimClient;
  readonly #input: CommandInput;
  readonly #menu = new BuildMenu(
    (kind) => {
      this.#putAway();
      const work = laidAs(kind);
      if (work) this.trenches.tool.start(work);
      else this.#lookForPlace(kind);
    },
    // Without a choice there is no row to choose from.
    () => (this.#first?.alone ? undefined : (this.structures.placed ?? this.trenches.placed)),
    (kind) => this.#refuse(kind),
  );
  readonly #bench = new Bench(
    {
      select: (units) => this.selection.replace(units),
      remove: (units) => this.selection.remove(units),
      centre: (units) => this.#centre(units),
      order: (order, other) => this.#use(order, other),
    },
    this.#menu.element,
  );
  readonly #ladder = new Ladder({
    recall: (group, go) => {
      if (this.selection.recall(group) && go) this.#centre(this.selection.units);
    },
    nextIdle: () => this.#nextIdle(),
    busy: () => this.usesTool,
  });
  /** The building that was clicked on last. */
  readonly #again = new Again<number>();
  /** How many can still be sent to turn into a building. */
  #settlers = Number.POSITIVE_INFINITY;
  /** The unit that was looked for last because it had nothing to do. */
  #visited: number | undefined;
  /** What there is to say about the selection, for as long as it stays the same. */
  #note = { version: -1, words: "" };
  readonly #badges = new WorksiteBadges();
  #sites = worksites([], [], [], PLAYER);
  /** What the badges were last made from. */
  #built: readonly [Structures["all"], Trenches["plans"]] = [[], []];
  readonly #signs = new SignPost();
  readonly #outlook: Outlook;
  /** What is below the mouse, and what a click there would do. */
  #under: Under | undefined;
  #deeds: readonly Deed[] = [];
  /** Whether that click is to say whom to guard. */
  #guards = false;
  #job: Job | undefined;
  /** What has been looked up for this frame, however often it is asked for. */
  #seen: { bodies?: Body[]; ground?: { x: number; y: number; at: Ground | undefined } } | undefined;
  #nextRoutes = 0;
  #asking = false;
  #checked: Snapshot | undefined;
  /** The selection that is shown, and when to look at it again. */
  #listed = -1;
  #nextRefresh = 0;
  /** What the only selected unit digs or builds. */
  #work: { unit: number; order: Order | undefined; progress: Progress | undefined } | undefined;
  #nextWork = 0;
  /** The places that the selected units were told to fire at. */
  #firings: readonly Firing[] = [];
  readonly #enemies = new Enemies(PLAYER);
  /** Whom each of the selected units guards. */
  #wards: ReadonlyMap<number, number> = new Map();

  /** What belongs to the selection goes into `page`. */
  constructor(
    view: View,
    sim: SimClient,
    surface: HTMLElement,
    right: RightButton,
    page: HTMLElement,
  ) {
    page.append(this.#ladder.element, this.#bench.element);
    this.selection.saved = (group) => {
      this.#ladder.saved(group);
      this.#nextRefresh = 0;
    };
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
      () => [...this.#acting(({ can_build }) => can_build)],
      (action) => {
        this.#order(action);
        // With Shift there may be another one, but only as long as somebody is left for it.
        if (--this.#settlers <= 0) this.structures.tool.stop();
      },
      (kind) => this.#refuse(kind),
      (kind) => this.#canHave(kind),
    );
    this.fire = new FireTool(surface, {
      placeAt: (x, y) => {
        const at = this.#groundAt(x, y);
        return at && placeIn(this.#lookUnder({ at, enemy: undefined }));
      },
      units: () => [...this.#gunners()],
      preview: async (units, at, queue) => {
        const about = { player: PLAYER, units, at_cm: centimetres(at), queue };
        return decodeFirings(await sim.call("query", { fire_at: about }));
      },
      fire: (units, at, queue) => {
        view.commands.ping(at.x, at.z, true);
        const how = { towards: undefined, aim: "move", queue, together: false } as const;
        this.#order(actionOf({ does: "fire-at", units, at }, how));
      },
      refused: () => this.refused(),
    });
    const throwing = (what: Load, wanted: (kind: UnitKind) => boolean) =>
      new Throwing(
        ...([what, view, sim, surface, PLAYER] as const),
        () => [...this.#acting(wanted)],
        (action) => this.#order(action),
        () => this.refused(),
      );
    this.smoke = throwing("smoke", ({ smoke }) => smoke);
    this.grenades = throwing("grenade", ({ grenades }) => grenades !== null);
    this.clouds = new Clouds(sim, (clouds, tick) => view.smoke.told(clouds, tick));
    this.back = new FallBack(view, sim, surface, PLAYER, (action) => this.#order(action));
    this.overlays = new Overlays(view, sim, () => this.selection.units[0]);
    this.cover = new CoverPreview(view, sim, PLAYER);
    this.#outlook = new Outlook((query) => sim.call("query", query));
    this.ranges = new Ranges(view, sim, () => this.structures.all, this.cover);
    const { tool } = this.trenches;
    this.#input = new CommandInput(
      surface,
      right,
      this.selection,
      {
        bodies: () => this.#bodies(),
        groundAt: (x, y) => this.#groundAt(x, y),
        groundPast: ({ x, z }, pageX, pageY) =>
          view.groundAt(pageX, pageY) ?? view.levelAt(pageX, pageY, view.heightAt(x, z)),
        onPage: (x, z) => view.onPage(x, z),
        send: (units, goal, how) => this.#give(units, this.#lookUnder(goal), how),
        wallAt: (x, y) => {
          const at = this.#groundAt(x, y);
          const wall = at && this.structures.at(at.x, at.z);
          return wall ? view.distanceTo(at.x, at.z) : Number.POSITIVE_INFINITY;
        },
        garrisonAt: (x, y) => {
          const at = this.#groundAt(x, y);
          return at && this.structures.at(at.x, at.z)?.garrison;
        },
        empty: (x, y) => {
          const at = this.stand && this.#groundAt(x, y);
          const structure = at && this.structures.at(at.x, at.z);
          const id = structure?.owner === PLAYER ? structure.id : undefined;
          const [spot, now] = [{ x, y }, performance.now()];
          if (id === undefined) this.quarters?.choose();
          else if (this.#again.of(spot, now) === id) this.quarters?.chooseAll(id);
          else {
            this.quarters?.choose(id);
            this.#again.note(spot, now, id);
          }
        },
        aside: (x, y) => {
          const at = this.#groundAt(x, y);
          if (!at || !this.quarters?.chosen.length) return;
          view.commands.ping(at.x, at.z);
          this.quarters.rally(at, this.structures.at(at.x, at.z)?.id);
        },
        able: (aim) => this.#acting((kind) => canDo(aim, kind)).size > 0,
        refused: () => this.refused(),
        stop: (units) => this.#order({ stop: { units } }),
        fallBack: (units, choose) => this.#fallBack(units, choose),
        centre: (units) => this.#centre(units),
        claimed: () => this.sandbox?.active === true,
        busy: () => this.#busy(),
        nothingLeft: () => this.nothingLeft(),
        nextIdle: () => this.#nextIdle(),
        wholeArmy: () => this.#wholeArmy(),
        nextKind: (by) => {
          const kinds = this.roster.kindsOf(this.selection.units);
          this.selection.pick(nextKind(kinds, this.selection.picked, by));
        },
        planTrench: () => this.#planTrench(),
        planStructure: () => this.#planStructure(),
        planFire: () => this.#planFire(),
        planSmoke: () => this.#planThrow(this.smoke),
        confirm: (queue) => tool.confirm(queue),
        cancel: () => {
          return this.#putAway();
        },
        back: () => {
          if (tool.active) {
            const chosen = this.trenches.placed;
            tool.back();
            if (chosen && !tool.active) this.#menu.start();
          } else if (this.structures.tool.active) {
            // Perhaps another building fits there.
            this.structures.tool.stop();
            this.#menu.start();
          } else if (!this.#putAway()) {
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
          if (trench) this.#order({ abandon_trench: { trench: trench.id } });
        },
      },
      PLAYER,
    );
  }

  /** For a new battle. */
  reset(): void {
    this.selection.closed = this.#sim.watched;
    this.selection.reset();
    this.trenches.reset();
    this.structures.reset();
    this.fire.stop();
    this.smoke.reset();
    this.grenades.reset();
    this.clouds.reset();
    this.back.reset();
    this.roster.clear();
    // The first units may have come before the news that the battle has begun.
    this.#checked = undefined;
    this.works.clear();
    this.#outlook.forget();
    this.#bench.reset();
    this.#visited = undefined;
  }

  /**
   * Sends whoever is selected to a point on the map, as a click on the ground there
   * would, or a second one. If this order was waiting for a place, it waits no
   * longer. Any other tool stays in use.
   */
  send(at: Ground, how: Omit<How, "towards">): void {
    const ground = { at, enemy: undefined, structure: undefined };
    const under = { ...ground, trench: this.trenches.workAt(at.x, at.z) };
    this.#give(this.selection.units, under, { ...how, towards: undefined });
    if (!how.queue && how.aim === this.#input.awaiting) this.#input.aim(undefined);
  }

  /** The order that waits for a place. Whom to guard is not one. */
  get awaitsPlace(): Aim | undefined {
    const { awaiting } = this.#input;
    return awaiting === "guard" ? undefined : awaiting;
  }

  /** Gives an order that is not about the selected units. */
  order(action: Action): void {
    this.#order(action);
  }

  /** Puts something where the selected units stand. */
  showInBar(element: HTMLElement): void {
    this.#bench.element.append(element);
  }

  /** Where the mouse is on the page, if it is over the field. */
  get pointer(): { x: number; y: number } | undefined {
    return this.#input.pointer;
  }

  /** What is said beside the mouse about the next click. */
  get sign(): Sign | undefined {
    return this.#signs.shown;
  }

  /** Shows all about the groups for a few seconds, or only their numbers again. */
  toggleGroups(): void {
    this.#ladder.toggle();
  }

  /** Call once per drawn frame. */
  frame(now: number): void {
    this.#ladder.frame(now);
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
      if (!this.#canBuild()) {
        this.structures.tool.stop();
        this.#menu.stop();
      }
      if (this.#gunners().size === 0) this.fire.stop();
      for (const { tool, units } of this.#throws) if (units().length === 0) tool.stop();
      // Now Z means something else.
      if (this.#gunners().size > 0) this.grenades.tool.stop();
      if (this.selection.size === 0) this.#input.aim(undefined);
    }
    if (now >= this.#nextRefresh) {
      this.#nextRefresh = now + REFRESH_MS;
      this.#refresh(now);
    }
    this.#bench.limit(this.#sim.info);
    this.#bench.building = this.#first;
    this.#bench.using = this.#tool;
    this.trenches.frame();
    this.structures.frame();
    this.#menu.frame(this.#sim.info, this.#canDig(), this.stand, this.#crew());
    this.#seen = {};
    this.fire.frame(now);
    this.clouds.frame();
    for (const throwing of this.#throws) {
      throwing.frame(now);
      this.#bench.wait(throwing.what, throwing.waits);
    }
    const thrown = this.#throwing;
    const enemies = thrown?.tool.plan ? this.#enemies.in(newest) : NOBODY;
    this.#view.throwPlan.show(thrown?.what ?? "smoke", thrown?.tool.plan, enemies);
    this.back.pointed = this.#bench.pointed === "back";
    this.back.frame(now, this.roster);
    const goal = this.#busy() ? undefined : this.#input.goal;
    const { units } = this.selection;
    this.#guards = goal?.aim === "guard";
    this.#under = goal && this.#lookUnder(goal);
    this.#deeds = this.#under ? this.#deedsOf(units, this.#under, goal?.aim ?? "move") : [];
    this.#aimFire();
    this.#markStructures();
    this.#view.hovered = goal && (goal.friend ?? this.#input.hovered);
    this.#view.hoveredStructure = this.#under?.structure?.id;
    this.#view.showsAll = this.#input.asksForAll;
    this.#showSign(units);
    this.trenches.pointedAt = this.#job?.trench;
    this.#updateSites();
    this.overlays.frame(now);
    this.#preview(now);
    this.#seen = undefined;
    if (now >= this.#nextRoutes && !this.#asking) {
      this.#nextRoutes = now + ROUTES_MS;
      void this.#showRoutes();
    }
  }

  /** Shows how units are doing. */
  #refresh(now: number): void {
    const [unit, ...others] = this.selection.units;
    const order = others.length > 0 ? undefined : this.roster.units.get(unit ?? -1)?.order;
    const works = isWork(order);
    // What was said about their last work does not fit another one.
    if (this.#work?.unit !== unit || this.#work?.order !== order) this.#work = undefined;
    if (works && unit !== undefined && now >= this.#nextWork) {
      this.#nextWork = now + PROGRESS_MS;
      void this.#askAbout(unit, order);
    }
    const holds = this.#firings.find((firing) => firing.unit === unit && !firing.queued);
    const { unit_kinds: kinds = [] } = this.#sim.info ?? {};
    const levels = levelsFor(this.#sim.info);
    const waits = holds && { waits: whyNot(holds, kinds) };
    const ward = this.roster.units.get(this.#wards.get(unit ?? -1) ?? -1);
    const guards = ward && { guards: one(kinds[ward.kind]) };
    const { units, version } = this.selection;
    // One alone says it beside its name.
    const waiting = units.length > 1 ? aboutWaiting(units, this.roster) : "";
    this.#bench.note = waiting || (this.#note.version === version ? this.#note.words : "");
    const progress =
      order === Order.Hold ? waits : order === Order.Guard ? guards : this.#work?.progress;
    const known = { unit_kinds: kinds, levels };
    this.#bench.update(now, this.selection, this.roster, known, progress);
    this.#ladder.update(this.selection, this.roster, kinds, this.#leads);
  }

  async #askAbout(unit: number, order: Order | undefined): Promise<void> {
    const answer = await this.#sim.call("query", { work: { unit } });
    const { info } = this.#sim;
    const progress = info && decodeWork(answer, info);
    const grows = info?.structures.find(({ name }) => name === progress?.builds)?.grows;
    this.#work = { unit, order, progress: progress && { ...progress, grows } };
  }

  /** Whose units the player leads. Those of nobody, while only watching. */
  get #leads(): number {
    return this.#sim.watched ? -1 : PLAYER;
  }

  /** The kinds of units that the player has. */
  get kinds(): Set<number> {
    const own = [...this.roster.units.values()].filter(({ owner }) => owner === this.#leads);
    return new Set(own.map(({ kind }) => kind));
  }

  /** Whether the next click is about a place on the battlefield. */
  get usesTool(): boolean {
    return this.#busy() || this.#input.aiming;
  }

  get #tool(): OrderName | undefined {
    if (this.#input.awaiting) return this.#input.awaiting;
    if (this.trenches.placed) return "structure";
    if (this.trenches.tool.active) return "trench";
    if (this.fire.active) return "fire";
    if (this.#throwing) return this.#throwing.what;
    if (this.back.tool.active) return "back";
    return this.structures.tool.active || this.#menu.active ? "structure" : undefined;
  }

  /** What the buttons do. The one of the tool in use puts it away. */
  #use(order: OrderName, other: boolean): void {
    const used = this.#tool === order;
    if (order === "stop") {
      this.#order({ stop: { units: this.selection.units } });
      return;
    }
    if (order === "back" && (other || !used)) {
      this.#input.aim(undefined);
      this.#fallBack(this.selection.units, other);
      return;
    }
    this.#putAway();
    this.#input.aim(!used && isAim(order) ? order : undefined);
    if (used) return;
    if (order === "trench") this.#planTrench();
    if (order === "structure") this.#planStructure();
    if (order === "fire") this.#planFire();
    if (order === "smoke" || order === "grenade") this.#planThrow(this.#throwingOf(order));
  }

  /** Selects the next engineers who have nothing to do, and goes there. */
  #nextIdle(): void {
    this.#visited = nextIdle(this.roster.idle(this.#leads), this.#visited);
    if (this.#visited === undefined) {
      this.refused();
      return;
    }
    this.selection.replace([this.#visited]);
    this.#centre([this.#visited]);
  }

  /** Selects everybody who fights, and the next time only who holds neither a trench nor a gun. */
  #wholeArmy(): void {
    const army = this.roster.army(this.#leads);
    if (army.length === 0) {
      this.refused();
      return;
    }
    const [trenches, guns] = [this.#entrenched(army), this.roster.atGuns(army)];
    const next = nextArmy(this.selection.units, army, new Set([...trenches, ...guns]));
    this.selection.replace(next);
    const { version } = this.selection;
    const left = next.length < army.length;
    this.#note = { version, words: aboutHolding(trenches, guns, left) };
  }

  /** Units with at least half of their members in a trench. */
  #entrenched(units: readonly number[]): number[] {
    const { newest } = this.#sim.playback;
    const members = new Map(units.map((unit) => [unit, 0]));
    newest?.unitIds.forEach((unit, i) => {
      const count = members.get(unit);
      if (count === undefined) return;
      const within = this.#view.ground.isTrench(newest.xOf(i), newest.zOf(i));
      members.set(unit, count + (within ? 1 : -1));
    });
    return units.filter((unit) => (members.get(unit) ?? -1) >= 0);
  }

  #planTrench(): void {
    this.#putAway();
    if (this.#canDig()) this.trenches.tool.start();
    else this.refused();
  }

  /** Shows what there is to build, or closes that again. */
  #planStructure(): void {
    const { active } = this.#menu;
    const first = this.#first;
    const placing = first !== undefined && this.structures.placed === first.kind;
    this.#putAway();
    if (!this.#canBuild()) this.refused();
    else if (!first) {
      if (!active) this.#menu.start();
    } else if (!this.#canHave(first.kind)) this.#refuse(first.kind);
    else if (!placing) this.#lookForPlace(first.kind);
  }

  /** Looks for a place for a building, or for as many as there are units to turn into them. */
  #lookForPlace(kind: string): void {
    const structure = this.#sim.info?.structures[this.#indexOf(kind)];
    const others = this.#acting((unit) => putsUp(unit, structure) && !unit.used_up).size;
    const units = [...this.#acting((unit) => putsUp(unit, structure) && unit.used_up)];
    const free = units.filter((unit) => this.roster.units.get(unit)?.order !== Order.Build);
    this.#settlers = others > 0 ? Number.POSITIVE_INFINITY : Math.max(1, free.length);
    this.structures.place(kind);
  }

  /** What the player's builders look for a place for without a choice, if there is such a thing. */
  get #first(): (FirstBuilding & { alone: boolean }) | undefined {
    const { info } = this.#sim;
    if (!info || !this.stand) return undefined;
    const { ours } = this.stand;
    const first = atOnce(info, ours, this.#canDig(), this.#crew());
    const { structure: at = -1, alone = false } = first ?? {};
    const kind = info.structures[at]?.name;
    if (kind === undefined) return undefined;
    return { kind, price: priceOf(this.stand, at) ?? 0, wait: this.#wait(kind), alone };
  }

  /** What a building costs in this match. */
  #priceOf(kind: string): number | undefined {
    return this.stand && priceOf(this.stand, this.#indexOf(kind));
  }

  #indexOf(kind: string): number {
    return this.#sim.info?.structures.findIndex(({ name }) => name === kind) ?? -1;
  }

  /** For a building that nobody can put up now. */
  #refuse(kind: string): void {
    this.refused();
    const missing = this.#lacks(kind);
    if (missing) this.tooEarly(missing);
    else if (this.#wait(kind)) this.tooDear(this.#priceOf(kind) ?? 0);
  }

  /** Whether everything stands that a building needs, and it can be paid. */
  #canHave(kind: string): boolean {
    return this.#lacks(kind) === "" && this.#wait(kind) === "";
  }

  /** What has to stand before a building can be begun, in words. Empty if it does. */
  #lacks(kind: string): string {
    const { structures = NOTHING } = this.#sim.info ?? {};
    return this.stand
      ? lacks(this.stand, needsOf(this.stand, this.#indexOf(kind)), structures)
      : "";
  }

  /** For how long a building is too expensive, in words. Empty if it is not. */
  #wait(kind: string): string {
    const price = this.#priceOf(kind);
    return this.stand && price !== undefined ? waitFor(price, this.stand.ledger) : "";
  }

  /** Those who do not fire at places throw a grenade there. */
  #planFire(): void {
    if (this.#gunners().size === 0) {
      this.#planThrow(this.grenades);
      return;
    }
    this.#putAway();
    this.fire.start();
  }

  /** Also while they still have to wait. Then the sign says for how long. */
  #planThrow({ tool, units }: Throwing): void {
    this.#putAway();
    if (units().length > 0) tool.start();
    else this.refused();
  }

  get #throws(): readonly Throwing[] {
    return [this.smoke, this.grenades];
  }

  #throwingOf(what: Load): Throwing {
    return what === "smoke" ? this.smoke : this.grenades;
  }

  /** What a place is being chosen for, if anything is to be thrown there. */
  get #throwing(): Throwing | undefined {
    return this.#throws.find(({ tool }) => tool.active);
  }

  /** Has units fall back, or lets the player `choose` where to. The second time it is the edge. */
  #fallBack(all: number[], choose: boolean): void {
    const chooses = this.back.tool.active;
    this.#putAway();
    const { info } = this.#sim;
    const falls = (kind = -1) => info?.unit_kinds[kind]?.falls_back !== false;
    const units = all.filter((unit) => falls(this.roster.units.get(unit)?.kind));
    // Where to can be said with nobody selected, but not for a side that never does it.
    const ever = info && ownKinds(info).some(({ falls_back }) => falls_back);
    const some = units.length > 0 || (choose && all.length === 0 && ever);
    if (!this.back.refuge || !some) this.refused();
    else if (!choose) this.#order({ fall_back: { units } });
    else if (chooses) this.back.toEdge();
    else this.back.tool.start();
  }

  /** Puts the tool in use away. Returns false if there is none. */
  #putAway(): boolean {
    const { trenches, structures, fire, back, sandbox } = this;
    const placing = [trenches.tool, structures.tool, fire, this.#throwing?.tool, back.tool];
    const tools = [...placing, sandbox, this.#menu];
    const inUse = tools.filter((tool) => tool?.active);
    for (const tool of inUse) tool?.stop();
    return inUse.length > 0;
  }

  /** Those who are to fire at a place. */
  #gunners(): Set<number> {
    return this.#acting(({ fires_at_places }) => fires_at_places);
  }

  #canDig(): boolean {
    return this.#acting(({ digs }) => digs).size > 0;
  }

  #crew(): Crew {
    return {
      tunnels: this.#acting((kind) => putsUp(kind, { tunnel: true })).size > 0,
      others: this.#acting((kind) => putsUp(kind, undefined)).size > 0,
    };
  }

  /** The finished mouths of the player's tunnels. */
  get #mouths(): readonly Structure[] {
    const kinds = this.#sim.info?.structures ?? NOTHING;
    return this.structures.all.filter(
      ({ kind, owner, finished }) => owner === PLAYER && finished && kinds[kind]?.tunnel === true,
    );
  }

  #canBuild(): boolean {
    return this.#acting(({ can_build }) => can_build).size > 0;
  }

  #bodies(): Body[] {
    const { frame } = this.#sim.playback;
    if (!this.#seen) return this.#view.bodies(frame);
    this.#seen.bodies ??= this.#view.bodies(frame);
    return this.#seen.bodies;
  }

  #groundAt(x: number, y: number): Ground | undefined {
    const known = this.#seen?.ground;
    if (known?.x === x && known.y === y) return known.at;
    const at = this.#view.groundAt(x, y);
    if (this.#seen) this.#seen.ground = { x, y, at };
    return at;
  }

  #lookUnder({ at, enemy, friend }: Pick<Goal, "at" | "enemy" | "friend">): Under {
    const structure = at && this.structures.at(at.x, at.z);
    const { holder, garrison = -1 } = structure ?? {};
    const isKnown = this.#sim.playback.newest?.unitIds.includes(garrison);
    const mouths = this.#mouths;
    const isMouth = mouths.some(({ id }) => id === structure?.id);
    return {
      at,
      enemy,
      friend,
      structure,
      isRemembered: holder !== undefined && holder !== PLAYER && !isKnown,
      razes: this.stand !== undefined,
      trench: at && this.trenches.workAt(at.x, at.z),
      tunnel: isMouth ? (mouths.length > 1 ? "open" : "alone") : undefined,
      vehicle: this.#damagedAt(),
    };
  }

  /** A damaged vehicle of ours that the mouse is on, if any of the selected can repair it. */
  #damagedAt(): Damaged | undefined {
    if (this.#acting(({ repairs }) => repairs).size === 0) return undefined;
    const state = this.roster.units.get(this.#input.hovered ?? -1);
    const [percent = 100] = state?.health ?? [];
    if (state?.owner !== PLAYER || percent === 100) return undefined;
    if (!this.#sim.info?.unit_kinds[state.kind]?.steers) return undefined;
    return { unit: state.unit, percent };
  }

  /** What a click does. Signs and orders both come from here. */
  #deedsOf(units: readonly number[], under: Under, aim: Aim): Deed[] {
    const kinds = this.#sim.info?.unit_kinds ?? [];
    const kindOf = (unit: number) => kinds[this.roster.units.get(unit)?.kind ?? -1];
    const isArmed = (unit: number) => kindOf(unit)?.weapons.length !== 0;
    if (aim === "patrol") return patrolsTo(under, units.filter(isArmed));
    if (aim === "guard") return guardsAt(under, units.filter(isArmed));
    const to = under.structure ?? under.at;
    const room = this.#room(under.structure?.kind ?? -1);
    const wall = this.#sim.info?.structures[under.structure?.kind ?? -1];
    const mouths = under.tunnel ? this.#mouths : [];
    const sent = units.map((unit): Sent => {
      const state = this.roster.units.get(unit);
      const { x, z, kind } = state ?? { x: 0, z: 0, kind: -1 };
      const { digs = false, can_build = false, can_garrison = false } = kinds[kind] ?? {};
      const { repairs = false, used_up = false } = kinds[kind] ?? {};
      // Whoever turns into a building can only begin one.
      const begins = under.structure?.finished === false && under.structure.health === 0;
      const { digs_tunnels = false, uses_tunnels: passes = false } = kinds[kind] ?? {};
      const mends = putsUp({ can_build, digs_tunnels }, wall);
      const builds = mends && (!used_up || begins);
      const distance = to ? Math.hypot(x - to.x, z - to.z) : 0;
      // Whoever is below is at none of them.
      const { above = { x, z, people: 0 } } = state ?? {};
      const away = (one: { x: number; z: number }) => Math.hypot(above.x - one.x, above.z - one.z);
      const nearest = to ? away(to) : 0;
      const here = above.people > 0 && mouths.every((one) => away(one) >= nearest);
      const razes = wall?.razed_by?.includes(kind) ?? false;
      const enters = can_garrison && room > 0;
      const unarmed = !isArmed(unit);
      return { unit, distance, digs, repairs, builds, enters, razes, unarmed, passes, here };
    });
    return deedsOf(under, sent, aim === "attack", PLAYER);
  }

  /** What is below the mouse while a place to fire at is being chosen. */
  #aimFire(): void {
    const { aim } = this.fire;
    if (aim) {
      this.#under = this.#lookUnder({ at: aim.at, enemy: undefined });
      this.#deeds = firesAt(this.#under, [...this.#gunners()]);
    }
    this.#view.aiming.show(areasOf(aim?.firings ?? [], true));
  }

  /** Shows what a click where the mouse is would do. */
  #showSign(units: number[]): void {
    const { pointer } = this.#input;
    const [deed] = this.#deeds;
    const { what, tool } = this.#throwing ?? {};
    const chooses = this.back.tool.active;
    if (deed?.does === "fire-at" || tool || chooses) {
      const kinds = this.#sim.info?.unit_kinds ?? [];
      const refuge = chooses && this.back.tool.at && refugeSign(this.back.refuge?.chosen === true);
      const sign = chooses
        ? refuge || undefined
        : tool
          ? tool.plan && what && throwSign(what, tool.plan, tool.pressed)
          : fireSign(this.fire.aim?.firings ?? [], kinds);
      this.#job = undefined;
      this.#badges.hint(undefined, pointer);
      this.#signs.frame(sign, pointer);
      return;
    }
    const enemy = deed?.does === "attack" ? deed.target : undefined;
    let open = true;
    if (deed) {
      const tick = this.#sim.playback.newest?.tick ?? 0;
      this.#outlook.frame({ units, version: this.selection.version, tick, enemy });
      open = this.#isOpen();
    }
    this.#job = deed && open ? this.#jobOf(deed) : undefined;
    this.#badges.hint(this.#hint(), pointer);
    const chance = enemy === undefined ? undefined : this.#outlook.against(enemy);
    let sign = deed && !this.#job ? signOf(deed, chance, open, this.#shootsBack(deed)) : undefined;
    if (!deed && units.length > 0 && this.#isHostile(this.#under)) sign = UNARMED;
    if (this.#guards) {
      const ward = this.roster.units.get(this.#under?.friend ?? -1);
      sign = guardSign(deed, ward?.kind, this.#sim.info?.unit_kinds ?? [], open);
    }
    this.#signs.frame(sign, pointer);
  }

  /** Whether a click there would be about an enemy, or about a building of his. */
  #isHostile({ enemy, structure, razes }: Partial<Under> = {}): boolean {
    if (enemy !== undefined) return true;
    const whose = structure?.holder ?? (razes ? structure?.owner : undefined);
    return whose !== undefined && whose !== PLAYER;
  }

  /** Whether they can get to what is below the mouse. */
  #isOpen(): boolean {
    const { structure, friend, vehicle } = this.#under ?? {};
    const at = this.roster.units.get(friend ?? vehicle?.unit ?? -1) ?? this.#under?.at;
    if (!structure) return !at || this.#outlook.leadsTo(at, CLOSE_M);
    const { width_cm = 0, depth_cm = 0 } = this.#sim.info?.structures[structure.kind] ?? {};
    return this.#outlook.leadsTo(structure, CLOSE_M + Math.max(width_cm, depth_cm) / 200);
  }

  /** What a click where the mouse is would do, if that needs saying. */
  #hint(): Hint | undefined {
    const { active, ghost } = this.structures.tool;
    const say = (obstacle: Obstacle) => inTheWay(obstacle, this.#sim.info?.unit_kinds ?? []);
    if (active) {
      const { placed = "" } = this.structures;
      const missing = this.#lacks(placed);
      if (missing) return { picture: "closed", words: `${missing} first` };
      const wait = this.#wait(placed);
      if (wait) return { picture: "crate", words: `Not enough supplies, ${wait}` };
      const { structures = NOTHING } = this.#sim.info ?? {};
      const place = structures.find(({ name }) => name === placed)?.grows ? GROWS : PLACE;
      if (ghost?.obstacle) return { ...place, words: say(ghost.obstacle) };
      return ghost?.fits === false ? NO_ROOM : place;
    }
    if (!this.#job) return undefined;
    const { work, percent, obstacle } = this.#job;
    return offerOf(work, percent, obstacle && say(obstacle));
  }

  /** The work that a click would set engineers to. */
  #jobOf(deed: Deed): Job | undefined {
    if (deed.does === "build" || deed.does === "repair") {
      const { health: percent, obstacle, kind } = deed.structure;
      const grows = deed.does === "build" && this.#sim.info?.structures[kind]?.grows;
      return { work: grows ? "grow" : deed.does, percent, obstacle };
    }
    if (deed.does === "fix") return { work: "repair", percent: deed.vehicle.percent };
    if (deed.does !== "dig" && deed.does !== "mend") return undefined;
    const { id, percent } = deed.trench;
    const lays = deed.does === "dig" && workOf(deed.trench) !== TRENCH;
    return { work: lays ? "lay" : deed.does, percent, trench: id };
  }

  /** Shows how far everything unfinished has come. */
  #updateSites(): void {
    const [structures, trenches] = [this.structures.all, this.trenches.plans];
    this.finished = [];
    if (structures !== this.#built[0] || trenches !== this.#built[1]) {
      this.#built = [structures, trenches];
      const dug = this.works.trenches(this.trenches.toDig);
      this.finished = [...dug, ...this.works.structures(structures)];
      const { info, watched } = this.#sim;
      const whose = watched ? undefined : PLAYER;
      this.#sites = worksites(structures, info?.structures ?? [], trenches, whose);
      this.#badges.update(this.#sites);
    }
    const kinds = this.#sim.info?.unit_kinds ?? [];
    const steers = (kind: number) => kinds[kind]?.steers === true;
    const whole = this.works.vehicles(this.roster.units.values(), steers);
    if (whole.length > 0) this.finished = [...this.finished, ...whole];
    if (this.#sim.watched) this.finished = [];
    this.#badges.place(this.#sites, (x, z, up) => this.#view.onPage(x, z, up));
  }

  /** Outlines what a click would send the selected units to, or select. */
  #markStructures(): void {
    const under = this.#under?.structure;
    const useful =
      under?.holder === this.#leads ||
      this.fire.active ||
      (this.#under?.isRemembered && this.#deeds.length > 0) ||
      this.#deeds.some((deed) =>
        deed.does === "attack" ? deed.target === under?.garrison : "structure" in deed,
      );
    const ghost = this.#ghost();
    const attacked = this.#view.commands.targets.units;
    const meant = useful && under ? [under] : (this.quarters?.chosen ?? []);
    const pointedAt = new Set(meant.map(({ id }) => id));
    this.#view.structures.mark(this.selection, attacked, pointedAt, ghost);
  }

  /** Whether the mouse is in use for something other than orders. */
  #busy(): boolean {
    const { trenches, structures, fire, back, sandbox } = this;
    const thrown = this.#throwing?.tool;
    const tools = [trenches.tool, structures.tool, fire, thrown, back.tool, sandbox];
    return tools.some((tool) => tool?.active);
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
    // Whoever guards somebody does not go to where the mouse is.
    const busy = this.#busy() || this.selection.size === 0 || this.#guards;
    const aims = !busy && this.#input.aims(now);
    const on = busy ? undefined : this.#under?.at;
    const structure = this.#under?.structure;
    const at = structure ? undefined : on;
    // Those who would dig there do not look for cover.
    const digs = this.#deeds.find((deed) => "trench" in deed)?.units ?? [];
    const everyone = march !== undefined || aims;
    const shown = this.#selected(({ uses_cover }) => everyone || uses_cover);
    const units = at ? [...shown].filter((unit) => !digs.includes(unit)) : [];
    this.#view.commands.march = units.length > 0 ? march : undefined;
    this.cover.frame(now, units, march ?? (at && { at }));
    if (this.fire.active) {
      this.#showReach();
      return;
    }

    // An enemy who stands there would be attacked from wherever that works.
    const goes = aims && this.#deeds[0]?.does !== "attack";
    this.ranges.frame((unit) => this.selection.has(unit), {
      asked: asksRange,
      aims,
      to: goes && at ? { at: march?.at ?? at, towards: march?.towards } : undefined,
      enters: goes && structure ? this.#guest() : this.#newHome(),
      chosen: this.quarters?.chosen ?? [],
      placed: this.#ghost(),
      // While a direction is drawn, the mouse is not where anything is to happen.
      point: on && pointer && !march && !this.#job ? { on, page: pointer } : undefined,
    });
  }

  /** From how far away the selected units can fire at a place. */
  #showReach(): void {
    const [units, { pointer }, { aim }] = [this.#gunners(), this.#input, this.fire];
    this.ranges.frame((unit) => units.has(unit), {
      asked: false,
      aims: true,
      fires: aim?.firings ?? [],
      point: aim && pointer && { on: aim.at, page: pointer },
    });
  }

  /** The unit that an order would send into a structure. */
  #guest(): Plans["enters"] {
    for (const deed of this.#deeds) {
      const [unit] = deed.units;
      if (deed.does === "enter" && unit !== undefined) return { unit, structure: deed.structure };
    }
    return undefined;
  }

  /** What is about to be built, as if those who build it went in. */
  #newHome(): Plans["enters"] {
    const ghost = this.#ghost();
    if (!ghost?.fits || this.#room(ghost.kind) === 0) return undefined;
    const [unit] = this.#selected(({ can_build, can_garrison }) => can_build && can_garrison);
    return unit === undefined ? undefined : { unit, structure: ghost };
  }

  /** The building that a place is being looked for, where it would stand. */
  #ghost() {
    const { ghost } = this.structures.tool;
    const kinds = this.#sim.info?.structures ?? NOTHING;
    const kind = kinds.findIndex(({ name }) => name === this.structures.placed);
    const fits = ghost?.fits === true && this.#canHave(this.structures.placed ?? "");
    return ghost && { kind, ...ghost, fits };
  }

  /** How far the building shoots that would be torn down, in metres. */
  #shootsBack(deed: Deed): number | undefined {
    if (deed.does !== "raze" || !deed.structure.finished) return undefined;
    const { structures, weapons } = this.#sim.info ?? { structures: [], weapons: [] };
    const gun = structures[deed.structure.kind]?.gun;
    return gun ? (weapons[gun.weapon]?.range_cm ?? 0) / 100 : undefined;
  }

  /** How many can shoot from inside a building. */
  #room(kind: number): number {
    return this.#sim.info?.structures[kind]?.ports.length ?? 0;
  }

  /** Tells units to do what a click there does. */
  #give(units: readonly number[], under: Under, how: How): void {
    const deeds = this.#deedsOf(units, under, how.aim);
    const [first] = deeds;
    if (!first) {
      if (how.aim === "guard" || this.#isHostile(under)) this.refused();
      return;
    }
    const target = "target" in first ? this.#place([first.target]) : undefined;
    const at = target ?? ("at" in first ? first.at : (under.structure ?? under.at));
    const fights = deeds.some(({ does }) => FIGHTS.includes(does));
    const hurry = !how.together && deeds.some(isGroup);
    if (at) this.#view.commands.ping(at.x, at.z, fights, hurry);
    for (const deed of deeds) this.#order(actionOf(deed, how));
  }

  #order(action: Action): void {
    // The computer leads them, and would not know what to make of it.
    if (this.#sim.watched) return;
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
      this.#showFirings([]);
      return;
    }
    this.#asking = true;
    try {
      const [routes, firings] = await Promise.all([
        this.#sim.call("query", { routes: { units } }),
        this.#sim.call("query", { fired_at: { units: this.selection.units } }),
      ]);
      const ownerOf = all ? (unit: number) => owners.get(unit) ?? 0 : undefined;
      const decoded = decodeRoutes(routes);
      this.#wards = new Map(
        decoded.flatMap(({ unit, ward }) => (ward === undefined ? [] : [[unit, ward]])),
      );
      this.#view.commands.showRoutes(decoded, ownerOf);
      this.#showFirings(decodeFirings(firings));
    } finally {
      this.#asking = false;
    }
  }

  #showFirings(firings: readonly Firing[]): void {
    this.#firings = firings;
    this.#view.firing.show(areasOf(firings));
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
