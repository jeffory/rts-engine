/** What a building is, for whoever points at it while choosing what to build. */

import { laidAs } from "../line-works.ts";
import { make } from "../sight/dom.ts";
import { building } from "../sight/pictures.ts";
import type { StructureKind, UnitKind } from "../sim/module.ts";
import { label } from "../words.ts";
import type { Known } from "./knowledge.ts";

/** "25 s for a squad of engineers" */
export function timeFor(
  { build_s }: Pick<StructureKind, "build_s">,
  units: readonly Pick<UnitKind, "can_build" | "members">[],
): string {
  const squad = units.find(({ can_build }) => can_build)?.members ?? 1;
  return `${Math.ceil(build_s / squad)} s for a squad of engineers`;
}

export function buildingCard(name: string, { structures, unit_kinds }: Known): HTMLElement {
  const kind = structures.find((some) => some.name === name);
  const card = make("div", "card building-card", building(name), make("h3", "", label(name, 1)));
  const laid = laidAs(name)?.card;
  if (laid) card.append(make("p", "about", laid.about), make("p", "", laid.pace));
  if (!kind) return card;
  card.append(make("p", "about", kind.about), make("p", "", timeFor(kind, unit_kinds)));
  // Nobody can go into it, and nothing else has a use yet.
  if (kind.ports.length === 0) card.append(make("p", "", "So far it only stands in the way."));
  return card;
}
