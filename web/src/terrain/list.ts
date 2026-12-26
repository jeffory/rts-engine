/** A plain array that grows, for output whose size is not known in advance. */
export class List {
  #data = new Float32Array(4096);
  length = 0;

  push(...values: number[]): void {
    if (this.length + values.length > this.#data.length) {
      const larger = new Float32Array(this.#data.length * 2);
      larger.set(this.#data);
      this.#data = larger;
    }
    for (const value of values) this.#data[this.length++] = value;
  }

  at(i: number): number {
    return this.#data[i] ?? 0;
  }

  add(i: number, value: number): void {
    this.#data[i] = this.at(i) + value;
  }

  set(i: number, values: readonly number[]): void {
    this.#data.set(values, i);
  }

  floats(): Float32Array<ArrayBuffer> {
    return this.#data.slice(0, this.length);
  }

  /** Rounds 0..1 to 0..255. */
  bytes(): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(this.length);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.min(1, Math.max(0, this.at(i))) * 255 + 0.5;
    }
    return bytes;
  }

  indices(): Uint16Array<ArrayBuffer> {
    const indices = new Uint16Array(this.length);
    indices.set(this.#data.subarray(0, this.length));
    return indices;
  }
}
