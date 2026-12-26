/** The camera while nobody plays: it waits, looks around, and goes to where a battle begins. */

import { type CameraPose, type CameraRig, PAN_SPEED } from "../render/camera.ts";
import type { Pose } from "./battles.ts";

/** Degrees to either side while it waits, and seconds for going there and back. */
const [LOOK, ROUND_SECONDS] = [5, 70];
/** Seconds from the start screen into the battle. */
const WAY_SECONDS = 1.8;
const TRY_SECONDS = 1.6;

interface Way {
  from: CameraPose;
  to: CameraPose;
  gone: number;
  done(): void;
}

export class Stage {
  readonly #rig: CameraRig;
  readonly #still: () => boolean;
  #waits: CameraPose | undefined;
  #seconds = 0;
  #way: Way | undefined;
  #trial: { from: CameraPose; gone: number; speed: number } | undefined;

  /** `still` says whether the player wants less motion. */
  constructor(rig: CameraRig, still: () => boolean) {
    [this.#rig, this.#still] = [rig, still];
  }

  wait(at: Pose): void {
    this.#way = this.#trial = undefined;
    this.#rig.jump(at);
    this.#waits = this.#rig.goal;
    this.#seconds = 0;
  }

  /** Leaves the camera to the player when it is there. */
  go(to: Pose): Promise<void> {
    const from = this.#rig.goal;
    // How steep it looks down from there is something only the rig knows.
    this.#rig.jump(to);
    const goal = this.#rig.goal;
    this.#rig.jump(from);
    this.#waits = this.#trial = undefined;
    return new Promise((done) => {
      this.#way = { from, to: goal, gone: 0, done };
    });
  }

  /** To one side with this speed in percent, and back to where it was. */
  tryOut(speed: number): void {
    if (this.#way || this.#still()) return;
    this.#trial = { from: this.#trial?.from ?? this.#rig.goal, gone: 0, speed };
  }

  get trying(): boolean {
    return this.#trial !== undefined;
  }

  /** Call once per drawn frame while the camera is not the player's. */
  frame(seconds: number): void {
    if (this.#way) this.#follow(this.#way, seconds);
    else if (this.#trial) this.#try(this.#trial, seconds);
    else if (this.#waits && !this.#still()) {
      this.#seconds += seconds;
      const turn = LOOK * Math.sin((2 * Math.PI * this.#seconds) / ROUND_SECONDS);
      this.#rig.jump({ ...this.#waits, heading: this.#waits.heading + turn });
    }
  }

  #follow(way: Way, seconds: number): void {
    way.gone += seconds / WAY_SECONDS;
    const share = this.#still() ? 1 : Math.min(1, way.gone);
    const eased = share < 0.5 ? 4 * share ** 3 : 1 - (2 - 2 * share) ** 3 / 2;
    this.#rig.jump(share < 1 ? between(way.from, way.to, eased) : way.to);
    if (share < 1) return;
    this.#way = undefined;
    way.done();
  }

  #try(trial: { from: CameraPose; gone: number; speed: number }, seconds: number): void {
    trial.gone += seconds;
    const { from, gone, speed } = trial;
    const half = TRY_SECONDS / 2;
    const away = Math.max(0, half - Math.abs(gone - half));
    const metres = (away * PAN_SPEED * from.distance * speed) / 100;
    const heading = (from.heading * Math.PI) / 180;
    this.#rig.jump({
      ...from,
      x: from.x + Math.cos(heading) * metres,
      z: from.z - Math.sin(heading) * metres,
    });
    if (gone >= TRY_SECONDS) this.#trial = undefined;
  }
}

/** The shorter way round. */
function between(from: CameraPose, to: CameraPose, share: number): CameraPose {
  const at = (key: keyof CameraPose) => from[key] + (to[key] - from[key]) * share;
  const turn = ((((to.heading - from.heading) % 360) + 540) % 360) - 180;
  return {
    x: at("x"),
    z: at("z"),
    distance: at("distance"),
    pitch: at("pitch"),
    heading: from.heading + turn * share,
  };
}
