/**
 * Everything that keys and the mouse do, for the list in the menu. What the
 * buttons above the list do is not in it, as they show their keys themselves.
 */

export const KEYS: readonly { about: string; keys: readonly [keys: string, does: string][] }[] = [
  {
    about: "Camera",
    keys: [
      ["W A S D", "Move. So do arrow keys and screen edges"],
      ["Q E", "Turn. So does dragging the wheel"],
      ["Wheel", "Zoom"],
      ["Right drag", "With nobody selected: pull the ground"],
      ["C", "To the last alert. Again: the one before"],
      ["P", "To the post"],
      ["U I O", "To a saved view. With Shift: save it"],
    ],
  },
  {
    about: "Orders",
    keys: [
      ["Right-click", "Move together, attack, or enter a bunker"],
      ["Twice", "Each goes there as fast as it can"],
      ["Right drag", "Move and look that way. Vehicles may reverse"],
      ["Shift", "With any order: after those already given"],
      ["F, click", "Attack-move: fight whoever they meet. A drag says where to look"],
      ["Z, click", "Fire at a place, seen or not. For weapons whose shells burst"],
      ["X", "Stop"],
      ["V", "Held: how far the selected units can shoot"],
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
      ["G", "All who fight. Again: not those in trenches or at guns"],
      ["Tab", "One kind of those selected. Shift: back"],
      ["Esc", "Put a tool away, or select nobody"],
    ],
  },
  {
    about: "Engineers",
    keys: [
      ["Full stop", "Go to the next ones with nothing to do"],
      ["T, clicks", "Plan a trench"],
      ["Enter", "Dig it"],
      ["B, drag", "Build a bunker, facing the way of the drag"],
      ["Right-click", "Go on with unfinished or damaged work"],
      ["Delete", "Over unfinished work: give it up"],
    ],
  },
];
