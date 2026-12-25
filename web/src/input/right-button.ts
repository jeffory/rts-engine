/** Tells a click with the right button from dragging with it held down. */

export interface Spot {
  x: number;
  y: number;
}

/** Further than this and a click becomes a drag. */
export const DRAG_PX = 6;

/** What `MouseEvent.buttons` has for the right button. */
const RIGHT = 2;

export class RightButton {
  /**
   * Called when the button goes down. Says whether dragging from there gives an
   * order. If not, it moves the camera.
   */
  pressed: (event: PointerEvent) => boolean = () => false;
  /** Called when the button is let go without having dragged. */
  clicked: (event: PointerEvent) => void = () => {};
  /** Called when it is let go after a drag that gives an order. */
  dropped: (event: PointerEvent) => void = () => {};
  readonly #view: HTMLElement;
  #start: Spot | undefined;
  #orders = false;
  #drag: { from: Spot; to: Spot } | undefined;

  constructor(view: HTMLElement) {
    this.#view = view;
    // Everywhere on the page, since a drag may end over a panel.
    addEventListener("contextmenu", (event) => event.preventDefault());
    view.addEventListener("pointerdown", (event) => {
      if (event.button !== 2) return;
      view.setPointerCapture(event.pointerId);
      this.#start = { x: event.clientX, y: event.clientY };
      this.#orders = this.pressed(event);
    });
    view.addEventListener("pointermove", (event) => {
      if (!this.#start) return;
      // Nobody is told that it was let go while another button is down.
      if (!(event.buttons & RIGHT)) {
        this.forget();
        return;
      }
      const [to, start] = [{ x: event.clientX, y: event.clientY }, this.#start];
      if (this.#drag) this.#drag.to = to;
      else if (Math.hypot(to.x - start.x, to.y - start.y) > DRAG_PX) {
        // From here and not from the start, or the view would jump that far.
        this.#drag = { from: to, to };
        view.classList.add(this.#orders ? "facing" : "dragging");
      }
    });
    view.addEventListener("pointerup", (event) => {
      if (event.button !== 2 || !this.#start) return;
      const [clicked, orders] = [!this.#drag, this.#orders];
      this.forget();
      if (clicked) this.clicked(event);
      else if (orders) this.dropped(event);
    });
    view.addEventListener("pointercancel", () => this.forget());
    addEventListener("blur", () => this.forget());
  }

  /** Where a drag of the camera began and where the mouse is now, during one. */
  get drag(): Readonly<{ from: Spot; to: Spot }> | undefined {
    return this.#orders ? undefined : this.#drag;
  }

  /** Whatever is being done with the button leads to nothing. */
  forget(): void {
    this.#start = this.#drag = undefined;
    this.#orders = false;
    this.#view.classList.remove("dragging", "facing");
  }
}
