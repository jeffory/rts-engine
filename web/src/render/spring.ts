/** Something heavy that swings back to where it belongs, a little too far each time. */
export class Spring {
  at = 0;
  #speed = 0;
  readonly #stiff: number;
  readonly #damped: number;

  constructor(stiff: number, damped: number) {
    this.#stiff = stiff;
    this.#damped = damped;
  }

  /** Changes its speed at once. */
  push(by: number): void {
    this.#speed += by;
  }

  advance(seconds: number, to = 0): void {
    // In small steps, as a spring runs away at a low frame rate.
    for (let left = seconds; left > 0; left -= 0.01) {
      const dt = Math.min(0.01, left);
      this.#speed += (this.#stiff * (to - this.at) - this.#damped * this.#speed) * dt;
      this.at += this.#speed * dt;
    }
  }
}
