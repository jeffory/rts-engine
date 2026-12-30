/** Everything that keys and the mouse do, in the order of the list. */

import type { Wish } from "../keys.ts";

/** A key that the player can change, or what is always the same. */
type Part = { wish: Wish } | { fixed: string } | { word: string };

export interface Row {
  parts: readonly Part[];
  does: string;
}

const key = (...wishes: Wish[]): Part[] => wishes.map((wish) => ({ wish }));
const fixed = (fixed: string): Part => ({ fixed });
const word = (word: string): Part => ({ word });
const row = (parts: Part[], does: string): Row => ({ parts, does });

export const LIST: readonly { about: string; rows: readonly Row[] }[] = [
  {
    about: "Camera",
    rows: [
      row(key("forward", "left", "back", "right"), "Move. So do arrow keys and screen edges"),
      row(key("turnLeft", "turnRight"), "Turn. So does dragging the wheel"),
      row([fixed("Wheel")], "Zoom"),
      row([fixed("Right drag")], "With nobody selected: pull the ground"),
      row(key("alert"), "To the last alert. Again: the one before"),
      row(key("post"), "To the post"),
      row(key("view1", "view2", "view3"), "To a saved view. With Shift: save it"),
    ],
  },
  {
    about: "The battle",
    rows: [
      row(key("pause"), "Pause, and go on"),
      row(key("slower", "faster"), "Slower and faster"),
      row(key("sound"), "Sound on and off"),
      row(key("settings"), "This page"),
      row(key("away"), "One step back. With nothing left to put away: the menu"),
    ],
  },
  {
    about: "Orders",
    rows: [
      row([fixed("Right-click")], "Move together, attack, or enter a bunker or a tunnel"),
      row([fixed("Twice")], "Each goes there as fast as it can"),
      row([fixed("Right drag")], "Move and look that way. Vehicles may reverse"),
      row([fixed("Shift")], "With any order: after those already given"),
      row(
        [...key("attack"), word("click")],
        "Attack-move: fight whoever they meet. A drag says where to look",
      ),
      row([...key("patrol"), word("click")], "Patrol: back and forth. Shift: more points"),
      row([...key("guard"), word("click")], "Guard one of your units, wherever it goes"),
      row(
        [...key("fire"), word("click")],
        "Fire at a place, seen or not. Rifle squads throw a grenade there",
      ),
      row(
        [...key("smoke"), word("click")],
        "Lay smoke that nobody sees or aims through. A drag turns it",
      ),
      row(key("stop"), "Stop"),
      row(key("fallBack"), "Fall back to your edge of the map. Shift: choose where to"),
      row(
        [word("Hold"), ...key("range")],
        "How far the selected units can shoot. Over a picture or a button: what it is for",
      ),
    ],
  },
  {
    about: "Selecting",
    rows: [
      row([fixed("Click, drag")], "Select units"),
      row([fixed("Double-click")], "All of that kind on the screen"),
      row([fixed("Shift")], "With either: add to them, or take one away"),
      row([fixed("Shift 1–9")], "Save them as a group"),
      row([fixed("1–9")], "Select a group. Twice goes there"),
      row([word("Tap"), ...key("groups")], "All about the groups. Again: only numbers"),
      row([word("Hold"), ...key("health")], "Health and group numbers of everybody"),
      row(key("army"), "All who fight. Again: not those in trenches or at guns"),
      row(key("kind"), "One kind of those selected. Shift: back"),
    ],
  },
  {
    about: "Engineers",
    rows: [
      row(key("idle"), "Go to the next ones with nothing to do"),
      row([...key("trench"), word("clicks")], "Plan a trench"),
      row(key("dig"), "Dig it"),
      row([...key("bunker"), word("drag")], "Choose what to build, then drag to where it faces"),
      row([fixed("Right-click")], "Go on with unfinished or damaged work"),
      row(key("giveUp"), "Over unfinished work: give it up"),
    ],
  },
];
