/**
 * Mouse and keyboard for the camera. Arrow keys pan and Q/E turn. The other
 * letters are left free for orders.
 */

import type { CameraDrive, CameraRig } from "../render/camera.ts";

const EDGE_PX = 14;
const DEGREES_PER_PX = 0.3;
/** Pixels of wheel movement in one notch of an ordinary mouse wheel. */
const WHEEL_NOTCH_PX = 100;

export class CameraInput {
  readonly #keys = new Set<string>();
  readonly #rig: CameraRig;
  readonly #view: HTMLElement;
  /** Where the pointer is, while it is over the page. */
  #pointer: { x: number; y: number } | undefined;
  #turning = false;

  constructor(view: HTMLElement, rig: CameraRig) {
    this.#view = view;
    this.#rig = rig;
    addEventListener("keydown", (event) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      this.#keys.add(event.code);
      if (event.code.startsWith("Arrow")) event.preventDefault();
    });
    addEventListener("keyup", (event) => this.#keys.delete(event.code));
    addEventListener("blur", () => this.#release());
    document.documentElement.addEventListener("pointerleave", () => {
      this.#pointer = undefined;
    });
    addEventListener("pointermove", (event) => {
      this.#pointer = { x: event.clientX, y: event.clientY };
      if (this.#turning) this.#rig.turn(-event.movementX * DEGREES_PER_PX);
    });
    view.addEventListener("pointerdown", (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      view.setPointerCapture(event.pointerId);
      this.#turning = true;
    });
    view.addEventListener("pointerup", (event) => {
      if (event.button === 1) this.#turning = false;
    });
    view.addEventListener("pointercancel", () => {
      this.#turning = false;
    });
    view.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        const px = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 33 : event.deltaY;
        this.#rig.zoom(Math.max(-3, Math.min(3, px / WHEEL_NOTCH_PX)));
      },
      { passive: false },
    );
  }

  drive(): CameraDrive {
    const held = (code: string) => Number(this.#keys.has(code));
    const edge = this.#edge();
    const limit = (v: number) => Math.max(-1, Math.min(1, v));
    return {
      right: limit(held("ArrowRight") - held("ArrowLeft") + edge.right),
      forward: limit(held("ArrowUp") - held("ArrowDown") + edge.forward),
      turn: held("KeyE") - held("KeyQ"),
    };
  }

  #edge(): { right: number; forward: number } {
    if (!this.#pointer || this.#turning) return { right: 0, forward: 0 };
    const { x, y } = this.#pointer;
    const { clientWidth: width, clientHeight: height } = this.#view;
    return {
      right: Number(x >= width - EDGE_PX) - Number(x < EDGE_PX),
      forward: Number(y < EDGE_PX) - Number(y >= height - EDGE_PX),
    };
  }

  #release(): void {
    this.#keys.clear();
    this.#pointer = undefined;
    this.#turning = false;
  }
}
