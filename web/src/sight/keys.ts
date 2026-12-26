/**
 * Everything that keys and the mouse do, for the list in the menu. What the
 * buttons above the list do is not in it, as they show their keys themselves.
 */

export const KEYS: readonly { about: string; keys: readonly [keys: string, does: string][] }[] = [
  {
    about: "Camera",
    keys: [
      ["W A S D", "Move. The arrow keys and the edges of the screen do so too"],
      ["Q E", "Turn. So does dragging with the middle button"],
      ["Wheel", "Zoom"],
      ["Right drag", "With nobody selected: pull the ground along"],
    ],
  },
  {
    about: "Selecting",
    keys: [
      ["Click, drag", "Select units"],
      ["Double-click", "All of that kind on the screen"],
      ["Shift", "With either: add to them, or take one away"],
      ["Shift 1–9", "Save them as a group"],
      ["1–9", "Select a group. Twice goes there"],
      ["Hold H", "Health and group numbers of everybody"],
      ["G", "Everybody who fights. Again: without those in trenches"],
      ["Tab", "One kind of those selected, then the next. Shift: back"],
      ["Esc", "Put a tool away, or select nobody"],
    ],
  },
  {
    about: "Orders",
    keys: [
      ["Right-click", "Move, attack, or enter a bunker"],
      ["Right drag", "Move, and look the way of the drag"],
      ["Shift", "With any order: after those already given"],
      ["F, click", "Attack-move: fight whoever they meet. A drag says where to look"],
      ["X", "Stop"],
    ],
  },
  {
    about: "Engineers",
    keys: [
      ["Full stop", "Go to the next ones with nothing to do"],
      ["T, clicks", "Plan a trench"],
      ["Enter", "Dig it"],
      ["B, drag", "Build a bunker, facing the way of the drag"],
      ["Right-click", "On unfinished or damaged work: go on with it"],
      ["Delete", "Over unfinished work: give it up"],
    ],
  },
];
