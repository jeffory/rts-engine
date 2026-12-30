import { Interpolator } from "./interpolator.ts";
import { isWatched } from "./kinds.ts";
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
  /** The first of a battle. */
  first: boolean;
  /** Without fog everything is seen. */
  foggy: boolean;
  /** Two bytes for each cell. Only good until `onSight` returns. */
  picture: Uint8Array;
}

/** The page's side of the worker: sends requests, plays back snapshots. */
export class SimClient {
  readonly playback = new Interpolator();
  info: BattleInfo | undefined;
  tickMs = 0;
  /** How long the last look at the ground took. */
  lookMs = 0;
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
  #begun: (() => void) | undefined;
  /** The last look that was asked for, and the last that was answered. */
  #looks = 0;
  #looked = 0;
  #nextId = 1;
  #pace: Pace = { paused: false, speed: 1 };

  /** The battle is shown as this player knows it, unless it is only watched. */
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
    this.#begun?.();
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

  /** Whether the computer plays all sides. Then there is nobody to give orders to. */
  get watched(): boolean {
    return isWatched(this.info);
  }

  /** Whether what the page knows of the ground is as new as the newest snapshot. */
  get looked(): boolean {
    return this.#looked >= this.#looks;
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

  #hear({ battle, look, foggy, picture, terrain, ms }: GroundNews): void {
    if (battle === this.#battle) {
      this.#looked = look;
      this.lookMs = ms;
      if (terrain) this.onTerrain(terrain);
      const first = this.#begun !== undefined;
      this.onSight({ first, foggy, picture });
      this.#begun?.();
      this.#begun = undefined;
    }
    this.#ground.postMessage({ spare: picture.buffer }, [picture.buffer]);
  }

  #receive(message: FromWorker): void {
    switch (message.type) {
      case "snapshot": {
        // Until the next battle has loaded, the last one goes on. What happened in
        // it would keep back everything that happens in the next until as late.
        if (message.battle !== this.#battle) {
          this.#post({ type: "recycle", buffers: [message.buffer] }, [message.buffer]);
          return;
        }
        this.tickMs = message.tickMs;
        this.#looks = message.looks;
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
