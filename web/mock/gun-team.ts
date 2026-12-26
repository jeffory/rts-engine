/**
 * Shows the ammunition drone and the minigun with the real view and real ground,
 * before the simulation knows of them. Not part of the game.
 */

import wasmUrl from "../generated/sim.wasm?url";
import { GAME_DATA } from "../src/content.ts";
import { Selection } from "../src/input/selection.ts";
import { View } from "../src/render/view.ts";
import { SimModule } from "../src/sim/module.ts";
import { dies, gunner, type Puppet, Stage, stands, Way } from "./puppets.ts";

const [NORTH, SOUTH] = [0, Math.PI];
const SPEED = 3.8;
const TRENCH = [
  [66, 47],
  [80, 44],
  [96, 48],
] as const;
/** A bank across the way, 2.2 m high. */
const SLOPE = [
  [28, 47],
  [52, 47],
] as const;
const cm = (points: readonly (readonly [number, number])[]) =>
  points.map(([x, z]) => [x * 100, z * 100]);

const flat = Way.round([43, 69], 8, 4);
const over = Way.round([41, 47], 5, 10);
const trench = new Way(TRENCH);
const team = (way: (speed: number, behind: number) => Puppet["play"], speed: number, step = 2.4) =>
  [
    { kind: "rifle_squad", weapon: "rifle", play: way(speed, 0) },
    { kind: "machine_gun_squad", weapon: "machine_gun", play: way(speed, step) },
    { kind: "ammo_drone", play: way(speed, 2 * step) },
  ] satisfies Puppet[];

const RIFLEMAN = { kind: "rifle_squad", weapon: "rifle" };
const lost: Puppet = { kind: "ammo_drone", play: dies(67, 76, SOUTH, 5) };
const CAST: Puppet[] = [
  // At the speed of the squad, and at a walk.
  ...team((speed, behind) => flat.round(speed, behind), SPEED),
  { kind: "ammo_drone", play: Way.round([43, 69], 4, 1.4).round(1, 0) },
  ...team((speed, behind) => over.round(speed, behind), SPEED),
  { kind: "ammo_drone", play: Way.round([34, 47], 2.5, 9).round(1.4, 0) },
  ...team((speed, behind) => trench.toAndFro(speed, 5.6 - behind), 2.6),

  { kind: "machine_gun_squad", weapon: "machine_gun", play: gunner(76, 63, NORTH, false) },
  { kind: "ammo_drone", play: stands(77.4, 64.5, NORTH + 0.3) },
  { kind: "rifle_squad", weapon: "rifle", play: stands(74.2, 63.6, NORTH) },
  { kind: "machine_gun_squad", weapon: "machine_gun", play: gunner(92, 47.0, NORTH, true) },
  { kind: "ammo_drone", play: stands(93.6, 47.4, NORTH) },

  { kind: "rifle_squad", weapon: "rifle", play: stands(56.5, 76, SOUTH) },
  { kind: "machine_gun_squad", weapon: "machine_gun", play: stands(58.6, 76, SOUTH) },
  { kind: "ammo_drone", play: stands(61, 76, SOUTH - 0.5) },
  { kind: "ammo_drone", play: dies(64, 76, SOUTH - 0.5, 5) },
  lost,
  { kind: "carver_pack", weapon: "claws", play: stands(70.5, 76, SOUTH) },
];

interface Spot {
  name: string;
  x: number;
  z: number;
  /** From how close it is best looked at. */
  close: number;
  heading?: number;
  /** What there is to see. */
  note: string;
}
const SPOTS: Spot[] = [
  {
    name: "Everything",
    x: 64,
    z: 63,
    close: 34,
    note: "Everything at once. Wheel: closer or further. Drag: move. Right button: turn.",
  },
  {
    name: "Side by side",
    x: 63.9,
    z: 75.5,
    close: 17,
    note: "Rifleman, gunner, and three drones: one stands, one is shut down after 5 seconds, one is destroyed. A creature on the right.",
  },
  {
    name: "Level ground",
    x: 43,
    z: 69,
    close: 17,
    note: "Outside: 3.8 m/s, as fast as the machine gun squad goes. Inside: 1 m/s.",
  },
  {
    name: "Slope",
    x: 38,
    z: 47,
    close: 24,
    heading: 60,
    note: "Over a bank and back. The one on the left goes at 1.4 m/s.",
  },
  {
    name: "Trench",
    x: 80,
    z: 45,
    close: 15,
    heading: 82,
    note: "Along the floor and back. It goes backwards there, because it cannot turn round.",
  },
  {
    name: "Gun in the open",
    x: 76,
    z: 63,
    close: 14,
    heading: 140,
    note: "Sets the gun up, fires five times, and packs it up.",
  },
  {
    name: "Gun on the edge",
    x: 92.5,
    z: 46,
    close: 14,
    heading: 150,
    note: "The same from the ledge in a trench. The drone waits on the floor.",
  },
];
const NORMAL_M = 62;

const element = (id: string) => document.getElementById(id) as HTMLElement;
const scenario = {
  name: "gun team",
  seed: 1,
  ticks: 1,
  units: [],
  sandbox: true,
  fog: false,
  map: {
    size_m: 128,
    ridges: [{ line_cm: cm(SLOPE), height_cm: 220, width_cm: 1400, flank_cm: 560 }],
    trenches: [cm(TRENCH)],
  },
};
const wasm = await fetch(wasmUrl);
const sim = await SimModule.create(await wasm.arrayBuffer());
sim.load(GAME_DATA, JSON.stringify(scenario));
const info = sim.info();
const [soldier] = info.unit_kinds;
if (soldier && !info.unit_kinds.some(({ name }) => name === "ammo_drone")) {
  info.unit_kinds.push({ ...soldier, name: "ammo_drone", members: 1, radius_cm: 50 });
}
const view = new View(element("view"), () => info, 0);
view.setMap(info.map_size_m);
const ground = sim.terrain();
if (ground) view.updateTerrain(ground);
await view.units.ready;

const wish = new URLSearchParams(location.search);
// For measuring: so many teams on the move, or as many riflemen instead.
for (let i = 0; i < Number(wish.get("crowd") ?? 0); i++) {
  const way = Way.round([32 + 6 * (i % 12), 66 + 3 * Math.floor(i / 12)], 2.4, 1.2);
  const members = team((speed, behind) => way.round(speed, behind), SPEED, 3.6);
  CAST.push(...(wish.has("rifles") ? members.map((who) => ({ ...who, ...RIFLEMAN })) : members));
}

const stage = new Stage(CAST, { kinds: info.unit_kinds, weapons: info.weapons });
const nobody = new Selection();
let [spot, close, rate] = [SPOTS[0] as Spot, false, Number(wish.get("rate") ?? 1)];

function look(): void {
  const { x, z, heading = 0, note } = spot;
  view.rig.jump({ x, z, distance: close ? spot.close : NORMAL_M, heading: close ? heading : 0 });
  element("note").textContent = note;
}

/** One of a row of buttons is pressed. */
function choice<T>(from: readonly [label: string, value: T][], now: () => T, set: (v: T) => void) {
  const row = document.createElement("div");
  const buttons = from.map(([label, value]) => {
    const button = document.createElement("button");
    button.textContent = label;
    button.onclick = () => {
      set(value);
      show();
    };
    return button;
  });
  const show = () => {
    from.forEach(([, value], i) => {
      buttons[i]?.setAttribute("aria-pressed", String(value === now()));
    });
  };
  show();
  row.append(...buttons);
  element("bar").append(row);
}

spot = SPOTS.find(({ name }) => name === wish.get("spot")) ?? spot;
close = wish.has("close");
choice(
  SPOTS.map((s): [string, Spot] => [s.name, s]),
  () => spot,
  (s) => {
    spot = s;
    look();
  },
);
choice(
  [
    ["Normal height", false],
    ["Close up", true],
  ],
  () => close,
  (c) => {
    close = c;
    look();
  },
);
choice(
  [
    ["Full speed", 1],
    ["A quarter", 0.25],
    ["Stop", 0],
  ],
  () => rate,
  (r) => {
    rate = r;
  },
);

const surface = element("view");
surface.oncontextmenu = (event) => event.preventDefault();
surface.onwheel = (event) => view.rig.zoom(Math.sign(event.deltaY));
surface.onpointermove = ({ buttons, movementX, movementY }) => {
  if (buttons & 2) view.rig.turn(movementX * 0.3);
  if (!(buttons & 1)) return;
  const { distance, heading } = view.rig.pose;
  const [sin, cos] = [Math.sin((heading * Math.PI) / 180), Math.cos((heading * Math.PI) / 180)];
  const [x, z] = [(-movementX * distance) / 1400, (-movementY * distance) / 1100];
  view.rig.pull(x * cos + z * sin, z * cos - x * sin);
};
look();

/** Goes on by some seconds and draws one picture. */
let clock = Number(wish.get("from") ?? 0);
function draw(seconds: number): void {
  const elapsed = seconds * rate;
  clock += elapsed;
  const events = stage.play(clock, (who) => (who === lost ? "destroyed" : "shut down"));
  view.render(stage.frame, events, nobody, seconds, elapsed, { right: 0, forward: 0, turn: 0 });
}

let last = performance.now();
let runs = true;
function loop(now: number): void {
  if (!runs) return;
  draw(Math.min(0.05, (now - last) / 1000));
  last = now;
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

/** For whoever takes pictures of this page: stops the clock and turns it by hand. */
Object.assign(globalThis, {
  mock: {
    view,
    draw,
    stop: () => {
      runs = false;
    },
  },
});
