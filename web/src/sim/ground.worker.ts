/**
 * Finds out which ground the player sees, away from the simulation, which has to
 * be ready for the next tick. It gets its orders from there and answers to the
 * page.
 */

import wasmUrl from "../../generated/sim.wasm?url";
import { GroundModule } from "./module.ts";
import type { GroundNews, ToGround } from "./protocol.ts";

/** Milliseconds from one look to the next, at least. */
const BETWEEN_MS = 45;

const module = fetch(wasmUrl)
  .then((response) => response.arrayBuffer())
  .then((bytes) => GroundModule.create(bytes));
const spare: ArrayBuffer[] = [];
/** The newest thing to look at, once the ground it goes with has been changed. */
let next: { look: number; eyes: ArrayBuffer } | undefined;
let ground: GroundModule | undefined;
let battle = 0;
let looked = Number.NEGATIVE_INFINITY;
/** A look is going to follow. */
let waiting = false;

function look(): void {
  waiting = false;
  if (!ground || !next) return;
  const { look, eyes } = next;
  next = undefined;
  const from = performance.now();
  looked = from;
  ground.look(eyes);
  const terrain = ground.terrain();
  const picture = ground.picture(spare.pop());
  const foggy = new Int32Array(eyes)[0] !== 0;
  const news: GroundNews = { battle, look, foggy, picture, ms: performance.now() - from, terrain };
  const { buffer } = picture;
  self.postMessage(news, { transfer: terrain ? [buffer, terrain] : [buffer] });
}

function receive(message: ToGround, loaded: GroundModule): void {
  if (message.type === "begin") {
    ground = loaded;
    ground.begin(message.map);
    battle = message.battle;
    looked = Number.NEGATIVE_INFINITY;
  }
  if (message.battle !== battle) return;
  if (message.terrain) loaded.change(message.terrain);
  next = { look: message.look, eyes: message.eyes };
  if (waiting) return;
  waiting = true;
  setTimeout(look, Math.max(0, looked + BETWEEN_MS - performance.now()));
}

/** So that the page hears of an error. It does not of a promise that fails. */
function fail(error: unknown): void {
  setTimeout(() => {
    throw error;
  });
}

self.onmessage = ({ data }: MessageEvent<{ port: MessagePort } | { spare: ArrayBuffer }>) => {
  if ("spare" in data) spare.push(data.spare);
  else {
    data.port.onmessage = ({ data }: MessageEvent<ToGround>) => {
      module.then((loaded) => receive(data, loaded)).catch(fail);
    };
  }
};
