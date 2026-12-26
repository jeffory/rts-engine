import { Interpolator } from "./interpolator.ts";
import type { BattleInfo } from "./module.ts";
import type { CallName, Calls, FromWorker, ToWorker } from "./protocol.ts";
import { decodeSnapshot } from "./snapshot.ts";

interface Waiting {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

/** Whether the battle goes on, and how fast. */
export interface Pace {
  paused: boolean;
  speed: number;
}

/** The page's side of the worker: sends requests, plays back snapshots. */
export class SimClient {
  readonly playback = new Interpolator();
  info: BattleInfo | undefined;
  tickMs = 0;
  onCrash: (message: string) => void = (message) => console.error(message);
  /** Gets every terrain change. The buffer is the receiver's to keep. */
  onTerrain: (patch: ArrayBuffer) => void = () => {};

  readonly #worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  readonly #waiting = new Map<number, Waiting>();
  #nextId = 1;
  #pace: Pace = { paused: false, speed: 1 };

  constructor() {
    this.#worker.onmessage = ({ data }: MessageEvent<FromWorker>) => this.#receive(data);
    this.#worker.onerror = (event) => this.onCrash(event.message);
  }

  async load(data: string, scenario: string, seed?: bigint): Promise<BattleInfo> {
    this.playback.reset();
    this.info = await this.call("load", {
      data,
      scenario,
      ...(seed === undefined ? {} : { seed }),
    });
    return this.info;
  }

  get pace(): Readonly<Pace> {
    return this.#pace;
  }

  /** Changes pause state, speed, or both. */
  async setPace(change: Partial<Pace>): Promise<void> {
    this.#pace = { ...this.#pace, ...change };
    this.playback.speed = this.#pace.speed;
    await this.call("pace", this.#pace);
  }

  call<K extends CallName>(
    type: K,
    ...[args]: Calls[K]["args"] extends undefined ? [] : [Calls[K]["args"]]
  ): Promise<Calls[K]["result"]> {
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve: resolve as Waiting["resolve"], reject });
      this.#post({ type, id, args } as ToWorker);
    });
  }

  #post(message: ToWorker, transfer: Transferable[] = []): void {
    this.#worker.postMessage(message, transfer);
  }

  #receive(message: FromWorker): void {
    switch (message.type) {
      case "snapshot": {
        this.tickMs = message.tickMs;
        const buffers = this.playback.push(decodeSnapshot(message.buffer));
        if (buffers.length > 0) this.#post({ type: "recycle", buffers }, buffers);
        return;
      }
      case "terrain":
        this.onTerrain(message.buffer);
        return;
      case "crashed":
        this.onCrash(message.message);
        return;
      case "reply":
        this.#take(message.id)?.resolve(message.value);
        return;
      case "failed":
        this.#take(message.id)?.reject(new Error(message.message));
        return;
    }
  }

  #take(id: number): Waiting | undefined {
    const waiting = this.#waiting.get(id);
    this.#waiting.delete(id);
    return waiting;
  }
}
