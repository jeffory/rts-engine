/**
 * Mouse and keyboard for the camera. The edges of the screen pan as the keys do.
 * The right button drags the ground along, and the middle one turns.
 */

import { keys, type Wish } from "../keys.ts";
import type { CameraDrive, CameraRig } from "../render/camera.ts";
import type { CameraSetting } from "./camera-setting.ts";
import type { RightButton } from "./right-button.ts";

/** The camera moves while the mouse is this close to an edge of the screen. */
export const EDGE_PX = 14;
const DEGREES_PER_PX = 0.3;
/** Pixels of wheel movement in one notch of an ordinary mouse wheel. */
const WHEEL_NOTCH_PX = 100;

export interface CameraTarget {
  readonly rig: CameraRig;
  /** The point on the ground under a point on the page. */
  groundAt(x: number, y: number): { x: number; z: number } | undefined;
  heightAt(x: number, z: number): number;
  /** The same as `groundAt` for level ground of some height. */
  levelAt(x: number, y: number, height: number): { x: number; z: number } | undefined;
}

export class CameraInput {
  /** What the keys that are down are for, by their place on the keyboard. */
  readonly #keys = new Map<string, Wish>();
  readonly #target: CameraTarget;
  readonly #rig: CameraRig;
  readonly #view: HTMLElement;
  readonly #right: RightButton;
  readonly #setting: Pick<CameraSetting, "speed" | "edges">;
  /** The point on the ground that is being dragged along. */
  #held: { x: number; y: number; z: number } | undefined;
  /** Where the pointer is, while it is over the page. */
  #pointer: { x: number; y: number } | undefined;
  #turning = false;
  /** Set by whatever has the mouse to itself, so that the edges of the screen do nothing. */
  resting: () => boolean = () => false;

  constructor(
    view: HTMLElement,
    target: CameraTarget,
    right: RightButton,
    setting: Pick<CameraSetting, "speed" | "edges">,
  ) {
    this.#view = view;
    this.#target = target;
    this.#rig = target.rig;
    this.#right = right;
    this.#setting = setting;
    addEventListener("keydown", (event) => {
      const wish = keys.wish(event);
      if (wish) this.#keys.set(event.code, wish);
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
    this.zoomOver(view);
  }

  /** Lets the wheel zoom while the mouse is over a part of the page. */
  zoomOver(part: HTMLElement): void {
    part.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        const px = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 33 : event.deltaY;
        this.#rig.zoom(Math.max(-3, Math.min(3, px / WHEEL_NOTCH_PX)));
      },
      { passive: false },
    );
  }

  /** Call once per drawn frame. */
  drive(): CameraDrive {
    this.#drag();
    const down = new Set(this.#keys.values());
    const held = (wish: Wish) => Number(down.has(wish));
    const edge = this.#edge();
    const speed = this.#setting.speed / 100;
    const limit = (v: number) => speed * Math.max(-1, Math.min(1, v));
    return {
      right: limit(held("right") - held("left") + edge.right),
      forward: limit(held("forward") - held("back") + edge.forward),
      turn: held("turnRight") - held("turnLeft"),
    };
  }

  /** Keeps what was under the mouse when the drag began under the mouse. */
  #drag(): void {
    const { drag } = this.#right;
    if (!drag) {
      this.#held = undefined;
      return;
    }
    if (!this.#held) {
      const { x, y } = drag.from;
      const at = this.#target.groundAt(x, y);
      this.#held = at && { ...at, y: this.#target.heightAt(at.x, at.z) };
    }
    const now = this.#held && this.#target.levelAt(drag.to.x, drag.to.y, this.#held.y);
    if (this.#held && now) this.#rig.pull(this.#held.x - now.x, this.#held.z - now.z);
  }

  #edge(): { right: number; forward: number } {
    if (
      !this.#setting.edges ||
      !this.#pointer ||
      this.#turning ||
      this.#right.drag ||
      this.resting()
    ) {
      return { right: 0, forward: 0 };
    }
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
