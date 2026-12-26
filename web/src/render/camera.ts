/** Where the camera is and how it moves. Knows nothing about input or Three.js. */

export interface CameraPose {
  /** Point on the ground the camera looks at, in metres. */
  x: number;
  z: number;
  distance: number;
  /** Degrees around the vertical axis. At 0 the camera looks north, along -z. */
  heading: number;
  /** Degrees above the horizon. */
  pitch: number;
}

/** Each from -1 to 1 at the usual speed. */
export interface CameraDrive {
  right: number;
  forward: number;
  turn: number;
}

const [NEAREST, FURTHEST] = [14, 120];
const ZOOM_PER_NOTCH = 1.14;
/** Share of the viewing distance covered per second. */
export const PAN_SPEED = 0.85;
const TURN_SPEED = 110;
/** Seconds for the camera to cover about two thirds of what is left to go. */
const EASE_SECONDS = 0.09;

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/** Shallow up close to see faces and cover, steep further out to see layout. */
function pitchFor(distance: number): number {
  return 36 + 20 * Math.sqrt((distance - NEAREST) / (FURTHEST - NEAREST));
}

export class CameraRig {
  /** What to draw now. It eases towards the goal. */
  pose: CameraPose = { x: 0, z: 0, distance: 62, heading: 0, pitch: pitchFor(62) };
  /** Height of the ground being looked at, eased so bumps do not shake the view. */
  groundHeight = 0;
  #goal: CameraPose = { ...this.pose };
  #size = 0;

  setMap(size: number): void {
    this.#size = size;
    this.jump({ x: size / 2, z: size / 2 });
  }

  /** Goes there at once. A pitch given here holds until the next zoom. */
  jump(pose: Partial<CameraPose>): void {
    if (pose.distance !== undefined && pose.pitch === undefined) {
      this.#goal.pitch = pitchFor(clamp(pose.distance, NEAREST, FURTHEST));
    }
    Object.assign(this.#goal, pose);
    this.pose = { ...this.#goal };
  }

  /** Where it is going to. */
  get goal(): CameraPose {
    return { ...this.#goal };
  }

  /** Takes up a whole view smoothly, and turns the shorter way round. */
  glideTo(view: CameraPose): void {
    const turn = (view.heading - this.#goal.heading) % 360;
    const heading = this.#goal.heading + ((turn + 540) % 360) - 180;
    this.#goal = { ...view, heading };
  }

  /** Goes there smoothly. */
  glide(x: number, z: number): void {
    [this.#goal.x, this.#goal.z] = [x, z];
  }

  /** Goes there at once, while a zoom or a turn that is under way goes on. */
  moveTo(x: number, z: number): void {
    this.pose.x = this.#goal.x = clamp(x, 0, this.#size);
    this.pose.z = this.#goal.z = clamp(z, 0, this.#size);
  }

  /** Moves at once, as when the ground is dragged along by hand. */
  pull(x: number, z: number): void {
    this.moveTo(this.pose.x + x, this.pose.z + z);
  }

  /** One notch of a mouse wheel is 1. Positive moves away. */
  zoom(notches: number): void {
    const distance = this.#goal.distance * ZOOM_PER_NOTCH ** notches;
    this.#goal.distance = clamp(distance, NEAREST, FURTHEST);
    this.#goal.pitch = pitchFor(this.#goal.distance);
  }

  turn(degrees: number): void {
    this.#goal.heading += degrees;
  }

  advance(seconds: number, drive: CameraDrive, ground: (x: number, z: number) => number): void {
    const goal = this.#goal;
    const heading = (goal.heading * Math.PI) / 180;
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const step = PAN_SPEED * goal.distance * seconds;
    goal.x = clamp(goal.x + (drive.right * cos - drive.forward * sin) * step, 0, this.#size);
    goal.z = clamp(goal.z - (drive.right * sin + drive.forward * cos) * step, 0, this.#size);
    goal.heading += drive.turn * TURN_SPEED * seconds;

    const share = 1 - Math.exp(-seconds / EASE_SECONDS);
    for (const key of ["x", "z", "distance", "heading", "pitch"] as const) {
      this.pose[key] += (goal[key] - this.pose[key]) * share;
    }
    const { x, z } = this.pose;
    this.groundHeight += (ground(x, z) - this.groundHeight) * share * 0.4;
  }
}
