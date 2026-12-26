/** Barrels that turn while the gun fires. */

export interface Spin {
  /** How far they are turned, in radians. */
  angle: number;
  /** How fast they turn, in radians per second. */
  rate: number;
}

const TURN = 2 * Math.PI;
/**
 * A real one turns much faster. At that speed a screen shows barrels that stand
 * still or go backwards, as there are only 60 pictures a second.
 */
const TOP_RATE = 2.5 * TURN;
const [UP_SECONDS, DOWN_SECONDS] = [0.25, 1.1];
/** Longer than from one shot to the next. */
const HOLDS_SECONDS = 0.15;

/** `ago` is how long ago the last shot was, in seconds. */
export function advance(spin: Spin, ago: number, seconds: number): void {
  const change = ago < HOLDS_SECONDS ? seconds / UP_SECONDS : -seconds / DOWN_SECONDS;
  spin.rate = Math.min(TOP_RATE, Math.max(0, spin.rate + change * TOP_RATE));
  spin.angle = (spin.angle + spin.rate * seconds) % TURN;
}
