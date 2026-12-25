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

function send(message: FromWorker, transfer: Transferable[] = []): void {
  self.postMessage(message, { transfer });
}

function runTicks(target: SimModule, ticks: number): void {
  if (ticks === 0) return;
  if (ticks > 1) target.step(ticks - 1);
  const start = performance.now();
  target.step(1);
  sendSnapshot(target, performance.now() - start);
}

function sendSnapshot(target: SimModule, tickMs: number): void {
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
    sim = loaded;
    sendSnapshot(loaded, 0);
    return loaded.info();
  }
  if (request.type === "pace") {
    Object.assign(pacer, request.args);
    return undefined;
  }
  if (!sim) throw new Error("no scenario loaded");
  switch (request.type) {
    case "command":
      return sim.command(request.args.player, request.args.action);
    case "step":
      runTicks(sim, request.args.ticks);
      return sim.tick;
    case "routes":
      return sim.routes(request.args.units);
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
  } catch (error) {
    sim = undefined;
    send({ type: "crashed", message: error instanceof Error ? error.message : String(error) });
  }
}, POLL_MS);
