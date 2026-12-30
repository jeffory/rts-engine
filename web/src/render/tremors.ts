/** Heavy blows shake the ground, and the eye of whoever looks at it from close by. */

const [HIGH_M, MOST_M] = [0.09, 0.16];
const [QUICK, LASTS_SECONDS] = [46, 0.45];
/** Half of it is left this far away, in metres. */
const HALF_M = 18;

export class Tremors {
  readonly #all: { x: number; z: number; ago: number; much: number }[] = [];

  /** `much` is compared to a heavy blow. */
  add(x: number, z: number, delay: number, much = 1): void {
    this.#all.push({ x, z, ago: -delay, much });
  }

  advance(seconds: number): void {
    for (const one of this.#all) one.ago += seconds;
    const left = this.#all.filter(({ ago }) => ago < LASTS_SECONDS);
    this.#all.splice(0, this.#all.length, ...left);
  }

  clear(): void {
    this.#all.length = 0;
  }

  /** How far the ground is up or down at a place, in metres. */
  at(x: number, z: number): number {
    let sum = 0;
    for (const { x: fromX, z: fromZ, ago, much } of this.#all) {
      if (ago <= 0) continue;
      const near = 1 / (1 + (Math.hypot(x - fromX, z - fromZ) / HALF_M) ** 2);
      sum -= much * near * HIGH_M * Math.sin(QUICK * ago) * (1 - ago / LASTS_SECONDS) ** 2;
    }
    return Math.max(-MOST_M, Math.min(MOST_M, sum));
  }
}
