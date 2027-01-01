/** What a kind of unit is good for: distances on a scale, and words beside it. */

import { icon } from "../icons.ts";
import { make } from "../sight/dom.ts";
import { mark } from "../sight/pictures.ts";
import { lessonOf, sharedLesson } from "../sight/rank.ts";
import { learnsTogether } from "../sim/kinds.ts";
import { label } from "../words.ts";
import { answersTo, factsOf, type Known, type Picture, type Row, rowsOf } from "./knowledge.ts";
import { scaleOf } from "./scale.ts";
import type { Clicks, Subject } from "./subjects.ts";

function draw(picture: Picture): Element {
  if (picture === "soldier") return icon("soldier");
  if (picture === "structure") return icon("bunker");
  return mark(picture.kind);
}

export function rowOf({ level, says, all }: Row): HTMLElement {
  // What is of no use is crossed out, as an order is that nobody can carry out.
  const seen = all.map(({ name, note, picture }) =>
    make("span", "seen", draw(picture), make("span", "", name), note && make("i", "", note)),
  );
  const words = level === "alarm" ? ["None of yours is good at it"] : seen;
  return make("div", level, make("dt", "", says), make("dd", "", ...words));
}

const clicksOf = ({ click, shift }: Clicks): HTMLElement =>
  make(
    "p",
    "clicks",
    make("kbd", "", "Click"),
    ` ${click}`,
    ...(shift ? [make("kbd", "", "Shift-click"), ` ${shift}`] : []),
  );

export function unitCard(
  subject: Extract<Subject, { about: "unit" | "wave" }>,
  known: Known,
  mine: ReadonlySet<number>,
): HTMLElement {
  const { kind } = subject;
  const facts = factsOf(kind, known);
  const name = known.unit_kinds[kind]?.name ?? "?";
  const comes = subject.about === "wave";
  const text = make("div", "text");
  if (comes) text.append(make("div", "title", make("h3", "", label(name, subject.count))));
  else if (!subject.alone) {
    const now = subject.now ? make("p", "now", subject.now) : "";
    const lacks = subject.lacks ? make("p", "lacks", `${subject.lacks} first.`) : "";
    text.append(make("div", "title", make("h3", "", label(name, 1)), now, lacks));
  }
  const rows = comes ? answersTo(kind, mine, known) : rowsOf(kind, known);
  text.append(make("p", "about", facts.about), make("dl", "standings", ...rows.map(rowOf)));
  const together = learnsTogether(known);
  const learns = known.unit_kinds[kind]?.learns ? lessonOf(known.levels) : "";
  const lesson = comes ? "" : together ? sharedLesson(together) : learns;
  const notes = facts.notes.map((note) => make("p", "", note));
  // The same for many kinds, so it is left out first where there is little room.
  if (lesson) notes.push(make("p", "lesson", lesson));
  if (notes.length > 0) text.append(make("div", "notes", ...notes));
  if (!comes && subject.clicks) text.append(clicksOf(subject.clicks));
  return make("div", `card scale-card ${comes ? "coming" : "own"}`, scaleOf(facts), text);
}
