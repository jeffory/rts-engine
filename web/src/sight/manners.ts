/** How the buttons on the page behave towards the battle behind them. */

const buttonAt = ({ target }: Event): Element | null =>
  target instanceof Element ? target.closest("button") : null;

export function teachManners(page: Document): void {
  // A click leaves the keyboard where it was, with the camera and the orders.
  page.addEventListener("mousedown", (event) => {
    if (buttonAt(event)) event.preventDefault();
  });
  // Whoever has walked to a button with Tab presses it, and gives no order.
  page.addEventListener("keydown", (event) => {
    if (event.code === "Enter" && buttonAt(event)) event.stopPropagation();
  });
}
