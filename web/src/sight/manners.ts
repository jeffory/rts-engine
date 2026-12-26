/** How the buttons on the page and the browser behave towards the battle behind them. */

import { keys } from "../keys.ts";

const buttonAt = ({ target }: Event): Element | null =>
  target instanceof Element ? target.closest("button") : null;

export function teachManners(page: Document): void {
  // A click leaves the keyboard where it was, with the camera and the orders.
  page.addEventListener("mousedown", (event) => {
    if (buttonAt(event)) event.preventDefault();
  });
  // Some browsers search the page or scroll it with keys that do something here,
  // and Space would also press the button that has the focus. Tab is told apart
  // where the units need it.
  for (const type of ["keydown", "keyup"] as const) {
    addEventListener(
      type,
      (event) => {
        const wish = keys.wish(event);
        if (wish && wish !== "kind") event.preventDefault();
      },
      { capture: true },
    );
  }
}
