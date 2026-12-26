import { Interpolator } from "./interpolator.ts";
import type { BattleInfo } from "./module.ts";
import type { CallName, Calls, FromWorker, GroundNews, ToWorker } from "./protocol.ts";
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

/** Which ground the player sees, and how well. */
export interface Sight {
  tick: number;
  /** Without fog everything is seen. */
  foggy: boolean;
  /** Two bytes for each cell. Only good until `onSight` returns. */
  picture: Uint8Array;
  /** How long it took to find out. */
  ms: number;
}

/** The page's side of the worker: sends requests, plays back snapshots. */
export class SimClient {
  readonly playback = new Interpolator();
  info: BattleInfo | undefined;
  tickMs = 0;
  onCrash: (message: string) => void = (message) => console.error(message);
  /** Gets every change of the terrain that the player knows of. The buffer is the receiver's to keep. */
  onTerrain: (patch: ArrayBuffer) => void = () => {};
  /** Gets to know which ground the player sees, about ten times a second. */
  onSight: (news: Sight) => void = () => {};

  readonly #worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  readonly #waiting = new Map<number, Waiting>();
  readonly #ground = new Worker(new URL("./ground.worker.ts", import.meta.url), {
    type: "module",
  });
  readonly #player: number;
  /** Counts the battles, so that nothing of the one before gets into the next. */
  #battle = 0;
  /** Waits for the first look at the ground of a battle. */
  #begun: () => void = () => {};
  #nextId = 1;
  #pace: Pace = { paused: false, speed: 1 };

  /** The battle is shown as this player knows it. */
  constructor(player: number) {
    this.#player = player;
    const { port1, port2 } = new MessageChannel();
    this.#post({ type: "ground", port: port1 }, [port1]);
    this.#ground.postMessage({ port: port2 }, [port2]);
    this.#ground.onmessage = ({ data }: MessageEvent<GroundNews>) => this.#hear(data);
    this.#ground.onerror = (event) => this.onCrash(event.message);
    this.#worker.onmessage = ({ data }: MessageEvent<FromWorker>) => this.#receive(data);
    this.#worker.onerror = (event) => this.onCrash(event.message);
  }

  async load(data: string, scenario: string, seed?: bigint): Promise<BattleInfo> {
    this.playback.reset();
    const battle = ++this.#battle;
    // Whoever still waits for the battle before waits no longer.
    this.#begun();
    const begun = new Promise<void>((resolve) => {
      this.#begun = resolve;
    });
    this.info = await this.call("load", {
      data,
      scenario,
      player: this.#player,
      battle,
      ...(seed === undefined ? {} : { seed }),
    });
    // Without its ground there is nothing to show.
    await begun;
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

  #hear({ battle, terrain, ...sight }: GroundNews): void {
    if (battle === this.#battle) {
      if (terrain) this.onTerrain(terrain);
      this.onSight({ ...sight, picture: new Uint8Array(sight.picture) });
      this.#begun();
    }
    this.#ground.postMessage({ spare: sight.picture }, [sight.picture]);
  }

  #receive(message: FromWorker): void {
    switch (message.type) {
      case "snapshot": {
        this.tickMs = message.tickMs;
        const buffers = this.playback.push(decodeSnapshot(message.buffer));
        if (buffers.length > 0) this.#post({ type: "recycle", buffers }, buffers);
        return;
      }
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
