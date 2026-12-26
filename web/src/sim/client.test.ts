import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SimClient } from "./client.ts";
import type { ToWorker } from "./protocol.ts";
import { EVENT_WORDS, HEADER_WORDS, SNAPSHOT_VERSION } from "./snapshot.ts";

/** Takes the place of a worker. Tests say what it answers. */
class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: (event: { data: unknown }) => void = () => {};
  readonly got: ToWorker[] = [];

  constructor() {
    FakeWorker.all.push(this);
  }

  postMessage(message: ToWorker): void {
    this.got.push(message);
  }
}

const SHOT = 1;

/** What the simulation sends after a tick in which somebody has fired. */
function shotIn(battle: number, tick: number) {
  const words = new Int32Array(HEADER_WORDS + EVENT_WORDS);
  words.set([SNAPSHOT_VERSION, tick, 0, 0, 1]);
  words.set([SHOT, tick], HEADER_WORDS);
  return { type: "snapshot", buffer: words.buffer, tickMs: 0, looks: 0, battle };
}

describe("SimClient", () => {
  beforeEach(() => {
    FakeWorker.all = [];
    vi.stubGlobal("Worker", FakeWorker);
  });
  afterEach(() => vi.unstubAllGlobals());

  function start() {
    const client = new SimClient(0);
    const [worker] = FakeWorker.all;
    if (!worker) throw new Error("no worker was started");
    const say = (data: unknown) => worker.onmessage({ data });
    void client.load("", "");
    say(shotIn(1, 132));
    client.playback.advance(0);
    client.playback.takeEvents();
    void client.load("", "");
    return { client, worker, say };
  }

  test("a battle does not begin with what still comes from the last one", () => {
    const { client, worker, say } = start();
    const late = shotIn(1, 133);
    say(late);
    expect(client.playback.newest).toBeUndefined();
    expect(worker.got.at(-1)).toEqual({ type: "recycle", buffers: [late.buffer] });
  });

  test("its first shots do not wait for those of the last one", () => {
    const { client, say } = start();
    say(shotIn(1, 133));
    say(shotIn(2, 1));
    client.playback.advance(0.05);
    expect(client.playback.takeEvents().map(({ tick }) => tick)).toEqual([1]);
  });
});
