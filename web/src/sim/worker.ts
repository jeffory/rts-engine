/** Owns the simulation. Nothing on the page can reach its state directly. */

import wasmUrl from "../../generated/sim.wasm?url";
import { SimModule } from "./module.ts";
import { Pacer } from "./pacer.ts";
import type { FromWorker, Request, ToWorker } from "./protocol.ts";

const POLL_MS = 4;

const pacer = new Pacer();
const spare: ArrayBuffer[] = [];
const module = fetch(wasmUrl)
  .then((response) => response.arrayBuffer())
  .then((bytes) => SimModule.create(bytes));
/** Set once a battle is loaded. Cleared by a crash. */
let sim: SimModule | undefined;
/** Orders were given while the battle is paused, and the page does not show them yet. */
let stale = false;
let tickMs = 0;

function send(message: FromWorker, transfer: Transferable[] = []): void {
  self.postMessage(message, { transfer });
}

function runTicks(target: SimModule, ticks: number): void {
  if (ticks === 0) return;
  // Not as soon as it goes on: until this tick it would show fewer orders again.
  target.standStill(pacer.paused);
  if (ticks > 1) target.step(ticks - 1);
  const start = performance.now();
  target.step(1);
  tickMs = performance.now() - start;
  sendSnapshot(target);
}

function sendSnapshot(target: SimModule): void {
  stale = false;
  const terrain = target.terrain();
  if (terrain) send({ type: "terrain", buffer: terrain }, [terrain]);
  const buffer = target.snapshot(spare.pop());
  send({ type: "snapshot", buffer, tickMs }, [buffer]);
}

async function handle(request: Request): Promise<unknown> {
  if (request.type === "load") {
    const loaded = await module;
    const { data, scenario, seed } = request.args;
    loaded.load(data, scenario, seed);
    loaded.standStill(pacer.paused);
    sim = loaded;
    tickMs = 0;
    sendSnapshot(loaded);
    return loaded.info();
  }
  if (request.type === "pace") {
    Object.assign(pacer, request.args);
    if (pacer.paused) sim?.standStill(true);
    stale ||= pacer.paused;
    return undefined;
  }
  if (!sim) throw new Error("no scenario loaded");
  switch (request.type) {
    case "command":
      stale ||= pacer.paused;
      return sim.command(request.args.player, request.args.action);
    case "step":
      runTicks(sim, request.args.ticks);
      return sim.tick;
    case "query":
      return sim.query(request.args);
    case "report":
      return sim.report();
    case "replay":
      return sim.replay();
    case "hash":
      return sim.hash();
  }
}

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === "recycle") {
    spare.push(...data.buffers);
    return;
  }
  handle(data).then(
    (value) => send({ type: "reply", id: data.id, value }),
    (error: unknown) =>
      send({
        type: "failed",
        id: data.id,
        message: error instanceof Error ? error.message : String(error),
      }),
  );
};

setInterval(() => {
  const ticks = pacer.due(performance.now());
  if (!sim) return;
  try {
    runTicks(sim, ticks);
    if (stale) sendSnapshot(sim);
  } catch (error) {
    sim = undefined;
    send({ type: "crashed", message: error instanceof Error ? error.message : String(error) });
  }
}, POLL_MS);
