/** Tells a click with the right button from dragging with it held down. */

interface Spot {
  x: number;
  y: number;
}

/** Further than this and a click becomes a drag. */
export const DRAG_PX = 6;

export class RightButton {
  /** Called when the button is let go without having dragged. */
  clicked: (event: PointerEvent) => void = () => {};
  readonly #view: HTMLElement;
  #start: Spot | undefined;
  #drag: { from: Spot; to: Spot } | undefined;

  constructor(view: HTMLElement) {
    this.#view = view;
    // Everywhere on the page, since a drag may end over a panel.
    addEventListener("contextmenu", (event) => event.preventDefault());
    view.addEventListener("pointerdown", (event) => {
      if (event.button !== 2) return;
      view.setPointerCapture(event.pointerId);
      this.#start = { x: event.clientX, y: event.clientY };
    });
    view.addEventListener("pointermove", (event) => {
      if (!this.#start) return;
      const [to, start] = [{ x: event.clientX, y: event.clientY }, this.#start];
      if (this.#drag) this.#drag.to = to;
      else if (Math.hypot(to.x - start.x, to.y - start.y) > DRAG_PX) {
        // From here and not from the start, or the view would jump that far.
        this.#drag = { from: to, to };
        view.classList.add("dragging");
      }
    });
    view.addEventListener("pointerup", (event) => {
      if (event.button !== 2 || !this.#start) return;
      const clicked = !this.#drag;
      this.#release();
      if (clicked) this.clicked(event);
    });
    view.addEventListener("pointercancel", () => this.#release());
    addEventListener("blur", () => this.#release());
  }

  /** Where the drag began and where the mouse is now, during one. */
  get drag(): Readonly<{ from: Spot; to: Spot }> | undefined {
    return this.#drag;
  }

  #release(): void {
    this.#start = this.#drag = undefined;
    this.#view.classList.remove("dragging");
  }
}
