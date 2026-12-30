/** Owns the simulation. Nothing on the page can reach its state directly. */

import wasmUrl from "../../generated/sim.wasm?url";
import { isWatched } from "./kinds.ts";
import { SimModule } from "./module.ts";
import { Pacer } from "./pacer.ts";
import type { FromWorker, Request, ToGround, ToWorker } from "./protocol.ts";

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
let battle = 0;
let wasClear = false;
/** How often the ground worker has been told to look. */
let looks = 0;
/** Resolves to the way to the ground worker. */
let connect: (port: MessagePort) => void = () => {};
const ground = new Promise<MessagePort>((resolve) => {
  connect = resolve;
});
let toGround: MessagePort | undefined;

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
  lookAround(target);
  const buffer = target.snapshot(spare.pop());
  send({ type: "snapshot", battle, buffer, tickMs, looks }, [buffer]);
}

/** Lets the ground worker find out what of the ground is seen now. */
function lookAround(target: SimModule, map?: ArrayBuffer): void {
  const [eyes, terrain] = [target.eyes(), target.terrain()];
  const clear = new Int32Array(eyes)[0] === 0;
  // Without fog everything is seen, and goes on being seen.
  if (clear && wasClear && !terrain && !map) return;
  wasClear = clear;
  const look = { battle, look: ++looks, eyes, terrain };
  const message: ToGround = map ? { type: "begin", map, ...look } : { type: "look", ...look };
  const all = [eyes, terrain, map];
  toGround?.postMessage(
    message,
    all.filter((buffer) => buffer !== undefined),
  );
}

async function handle(request: Request): Promise<unknown> {
  if (request.type === "load") {
    const loaded = await module;
    toGround = await ground;
    const { data, scenario, seed, player } = request.args;
    loaded.load(data, scenario, seed);
    const info = loaded.info();
    // Without a player everything is shown. Those who fight still have their fog.
    if (!isWatched(info)) loaded.watchAs(player);
    loaded.standStill(pacer.paused);
    battle = request.args.battle;
    lookAround(loaded, loaded.map());
    sim = loaded;
    tickMs = 0;
    sendSnapshot(loaded);
    return info;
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
  if (data.type === "ground") {
    connect(data.port);
    return;
  }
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
