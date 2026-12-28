/** Decides which ranges are on show: on the ground, on the minimap and in words. */

import type { CoverPreview } from "../cover-preview.ts";
import { type Ground, headingTo } from "../input/facing.ts";
import type { Spot } from "../input/right-button.ts";
import type { Ghost } from "../render/structure-view.ts";
import type { View } from "../render/view.ts";
import { make, show, write } from "../sight/dom.ts";
import type { SimClient } from "../sim/client.ts";
import type { Firing } from "../sim/firing.ts";
import type { WeaponKind } from "../sim/module.ts";
import type { Structure } from "../sim/structures.ts";
import {
  addGarrison,
  addGun,
  addPlaces,
  addUnits,
  addUnitsAt,
  forPlaces,
  type Guns,
  judge,
  membersOf,
  Reaches,
  type Site,
  type Verdict,
} from "./reaches.ts";

/** What the player is about to do, as far as ranges are concerned. */
export interface Plans {
  /** The key is down that shows how far they can shoot. */
  asked: boolean;
  /** Where the selected units are about to be sent, and which way they would look. */
  to?: { at: Ground; towards: Ground | undefined } | undefined;
  /** What a unit is about to go into, or to build. */
  enters?: { unit: number; structure: Structure | Ghost } | undefined;
  /** Buildings that are chosen, and may shoot by themselves. */
  chosen?: readonly Structure[];
  /** One that a place is being looked for. */
  placed?: Ghost | undefined;
  /** An order is being aimed, even if it would not send anybody anywhere. */
  aims: boolean;
  /** Where the mouse points, if that needs words. */
  point?: { on: Ground; page: Spot } | undefined;
  /**
   * What is known about firing at that place, if one is being chosen. Then only
   * what can do that counts, and the sign has the words for it.
   */
  fires?: readonly Firing[] | undefined;
}

export class Ranges {
  /** How far the selected units reach from where they are. */
  readonly now = new Reaches();
  /** The same from where they would be after the order that is being aimed. */
  readonly next = new Reaches();
  /** Whether the first of these is on the ground too, and not just on the minimap. */
  onGround = false;
  /** What is said beside the mouse. */
  verdict: Verdict | undefined;

  readonly #view: View;
  readonly #sim: SimClient;
  readonly #structures: () => readonly Structure[];
  readonly #cover: CoverPreview;
  readonly #metres = make("b");
  readonly #words = make("span");
  readonly #finder = make("div", "", this.#metres, this.#words);
  /** What can be fired at a place, for the weapons of this battle. */
  #guns: { of: readonly WeaponKind[]; are: Guns } = { of: [], are: [] };

  constructor(
    view: View,
    sim: SimClient,
    structures: () => readonly Structure[],
    cover: CoverPreview,
  ) {
    [this.#view, this.#sim, this.#structures, this.#cover] = [view, sim, structures, cover];
    this.#finder.id = "finder";
    this.#finder.hidden = true;
    document.body.append(this.#finder);
  }

  /** Call once per drawn frame. */
  frame(selected: (unit: number) => boolean, plans: Plans): void {
    const { asked, to, enters, chosen = [], placed, aims, point, fires } = plans;
    const { frame } = this.#sim.playback;
    const weapons = this.#sim.info?.weapons ?? [];
    this.now.clear();
    // Some of them go somewhere else first.
    const away = new Map(
      fires?.filter(({ queued }) => queued).map(({ unit, from }) => [unit, from]),
    );
    const guns = fires ? this.#forPlaces(weapons) : weapons;
    const stays = (unit: number) => selected(unit) && !away.has(unit);
    addUnits(this.now, frame, stays, guns, (unit) => this.#hostOf(unit));
    addUnitsAt(this.now, frame, guns, away);
    for (const one of chosen) this.#addGun(this.now, one);

    this.next.clear();
    if (placed) this.#addGun(this.next, placed);
    const { at: from, heading, places } = this.#cover;
    if (enters) {
      const site = this.#siteOf(enters.structure);
      if (site) addGarrison(this.next, weapons, site, membersOf(frame, enters.unit));
    } else if (to && from) {
      const by = { x: to.at.x - from.x, z: to.at.z - from.z };
      const now = to.towards && headingTo(to.at, to.towards);
      const turn = now !== undefined && heading !== undefined ? now - heading : 0;
      addPlaces(this.next, frame, weapons, places, { by, turn });
    }

    this.onGround = (asked || aims || chosen.length > 0) && this.now.count > 0;
    this.#view.terrain.ranges.show(
      this.onGround ? this.now : undefined,
      this.next.count > 0 ? this.next : undefined,
    );
    this.verdict =
      (asked || aims) && point ? judge(this.now, weapons, point.on.x, point.on.z) : undefined;
    if (this.verdict && fires) this.verdict.words = "";
    this.#say(point?.page);
  }

  #forPlaces(weapons: readonly WeaponKind[]): Guns {
    if (this.#guns.of !== weapons) this.#guns = { of: weapons, are: forPlaces(weapons) };
    return this.#guns.are;
  }

  #addGun(out: Reaches, one: Structure | Ghost): void {
    const site = this.#siteOf(one);
    if (site) addGun(out, this.#sim.info?.weapons ?? [], site);
  }

  #hostOf(unit: number): Site | undefined {
    const host = this.#structures().find(({ garrison }) => garrison === unit);
    return host && this.#siteOf(host);
  }

  #siteOf({ kind, x, z, heading }: Structure | Ghost): Site | undefined {
    const def = this.#sim.info?.structures[kind];
    return def && { x, z, heading, kind: def };
  }

  #say(page: Spot | undefined): void {
    show(this.#finder, this.verdict !== undefined);
    if (!this.verdict || !page) return;
    const { metres, words, reached } = this.verdict;
    write(this.#metres, `${metres} m`);
    write(this.#words, words);
    this.#finder.classList.toggle("no", !reached);
    this.#finder.style.transform = `translate(${page.x + 20}px, ${page.y + 14}px)`;
  }
}
