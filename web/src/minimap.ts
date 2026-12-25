/**
 * The map in the corner: the ground, who is where, and what the camera sees. A
 * click moves the camera, and a right-click the selected units. Its place on the
 * page and its frame are in `index.html`, and it fills whatever size it has there.
 */

import { grown, paintGround } from "./minimap/ground.ts";
import { Fill, sortUnits, spotOn, UnderFire } from "./minimap/marks.ts";
import { PLAYER, type Player } from "./player.ts";
import { PING_SECONDS, TEAM_MARKS } from "./render/command-view.ts";
import { ENEMY } from "./render/health-bars.ts";
import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import { kindIn } from "./sim/snapshot.ts";
import type { Area } from "./terrain/field.ts";

/** On a screen of 60 Hz, units are drawn in every fourth frame. */
const REDRAW_MS = 60;
/** Twice this is how long it takes to blink once. */
const BLINK_MS = 250;
const MOST_PIXELS_RATIO = 2;

const css = (hex: number): string => `#${hex.toString(16).padStart(6, "0")}`;

const EDGE = "#17130e";
const SELECTED = "#f2ead2";
/** By `Fill`. */
const FILLS = ["", css(ENEMY.full), css(TEAM_MARKS[PLAYER]), "#ffffff"] as const;
const team = (player: number) => FILLS[player === PLAYER ? Fill.Own : Fill.Enemy];
/** A bunker with nobody inside. */
const EMPTY = "#c9bb9c";
const POST = "#f0dca0";
const ALARM = "#ff4a2a";

/** In pixels of the page. A tank is this much larger for each metre of its radius. */
const [SMALLEST, PER_RADIUS] = [2, 1.5];
const BUNKER = 8;
/** An order is marked by a ring that closes in on the place. */
const [PING, PING_AT_FIRST] = [2, 9];

function layer(): CanvasRenderingContext2D {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) throw new Error("this browser cannot draw");
  return context;
}

export class Minimap {
  readonly element = document.createElement("div");
  readonly #view: View;
  readonly #sim: SimClient;
  readonly #player: Player;
  /** One pixel for each cell. Not on the page, as it is scaled. */
  readonly #ground = layer();
  #pixels = new ImageData(1, 1);
  /** The ground with everybody on it. */
  readonly #field = layer();
  /** On top of that, what has to keep up with the camera and the mouse. */
  readonly #glass = layer();
  /** Real pixels for each one of the page. */
  #ratio = 1;
  #next = 0;
  readonly #fire = new UnderFire();
  #fills = new Uint8Array(1024);
  /** What the camera sees, and what is drawn of it. */
  readonly #seen = new Float32Array(8);
  readonly #outlined = new Float32Array(8);
  #pinged = false;
  #pointed = false;

  constructor(view: View, sim: SimClient, player: Player) {
    [this.#view, this.#sim, this.#player] = [view, sim, player];
    const { element } = this;
    element.id = "minimap";
    element.setAttribute("role", "img");
    element.setAttribute("aria-label", "Map of the battlefield");
    element.append(this.#field.canvas, this.#glass.canvas);

    element.addEventListener("pointerdown", (event) => {
      if (event.button === 2) player.send(this.#spot(event), event.shiftKey);
      if (event.button !== 0) return;
      element.setPointerCapture(event.pointerId);
      this.#look(event);
    });
    element.addEventListener("pointermove", (event) => {
      if (element.hasPointerCapture(event.pointerId)) this.#look(event);
    });
    element.addEventListener("pointerenter", () => {
      this.#pointed = true;
    });
    element.addEventListener("pointerleave", () => {
      this.#pointed = false;
    });
    new ResizeObserver(() => this.#resize()).observe(this.#field.canvas);
    // Zooming the page changes how many real pixels there are, and nothing else.
    addEventListener("resize", () => this.#resize());
  }

  /** Whether the mouse is over it, or still busy with a drag that began there. */
  get pointed(): boolean {
    return this.#pointed;
  }

  /** Paints the parts of the ground that have changed. */
  repaint(areas: readonly Area[]): void {
    const { ground } = this.#view;
    const { size } = ground;
    if (this.#pixels.width !== size) {
      this.#pixels = new ImageData(size, size);
      Object.assign(this.#ground.canvas, { width: size, height: size });
      this.#outlined.fill(Number.NaN);
    }
    for (const area of areas) {
      const wider = grown(area, size);
      const { x0, z0, x1, z1 } = wider;
      paintGround(ground, wider, this.#pixels.data);
      this.#ground.putImageData(this.#pixels, 0, 0, x0, z0, x1 - x0, z1 - z0);
    }
  }

  /** Call once per drawn frame, when the camera has moved. */
  frame(now: number): void {
    if (this.#view.ground.size === 0 || this.#field.canvas.width === 0) return;
    if (now >= this.#next) {
      this.#next = now + REDRAW_MS;
      this.#drawField(now);
    }
    this.#drawGlass();
  }

  #spot({ clientX, clientY }: PointerEvent): { x: number; z: number } {
    const box = this.#field.canvas.getBoundingClientRect();
    return spotOn(box, clientX, clientY, this.#view.ground.size);
  }

  #look(event: PointerEvent): void {
    const { x, z } = this.#spot(event);
    this.#view.rig.moveTo(x, z);
  }

  #resize(): void {
    const { clientWidth: width, clientHeight: height } = this.#field.canvas;
    this.#ratio = Math.min(devicePixelRatio, MOST_PIXELS_RATIO);
    for (const { canvas } of [this.#field, this.#glass]) {
      canvas.width = Math.round(width * this.#ratio);
      canvas.height = Math.round(height * this.#ratio);
    }
    // A canvas forgets everything when its size is set.
    this.#field.imageSmoothingQuality = "high";
    this.#next = 0;
    this.#outlined.fill(Number.NaN);
  }

  /** Real pixels for each metre. */
  get #scale(): number {
    return this.#field.canvas.width / this.#view.ground.size;
  }

  #drawField(now: number): void {
    const context = this.#field;
    const { width, height } = context.canvas;
    const bright = Math.floor(now / BLINK_MS) % 2 === 0;
    context.drawImage(this.#ground.canvas, 0, 0, width, height);
    this.#drawUnits(context, now, bright);
    this.#drawStructures(context, bright);
    this.#drawPost(context, bright);
  }

  #drawPost(context: CanvasRenderingContext2D, bright: boolean): void {
    const { post, alarm } = this.#view.commands;
    if (!post) return;
    const scale = this.#scale;
    const px = this.#ratio;
    context.beginPath();
    context.arc(post.x * scale, post.z * scale, post.radius * scale, 0, 2 * Math.PI);
    context.lineWidth = 3 * px;
    context.strokeStyle = EDGE;
    context.stroke();
    context.lineWidth = 1.5 * px;
    context.strokeStyle = alarm && bright ? ALARM : POST;
    context.stroke();
  }

  #drawUnits(context: CanvasRenderingContext2D, now: number, bright: boolean): void {
    const { frame } = this.#sim.playback;
    if (frame.count > this.#fills.length) this.#fills = new Uint8Array(2 * frame.count);
    this.#fire.update(frame, now);
    sortUnits(frame, PLAYER, this.#fire, bright, this.#fills);
    // All borders first, so that a squad has one around it and none inside.
    this.#addUnits(context, EDGE, 1, undefined, false);
    this.#addUnits(context, SELECTED, 1, undefined, true);
    for (let fill = 1; fill < FILLS.length; fill++) {
      this.#addUnits(context, FILLS[fill] ?? "", 0, fill, undefined);
    }
  }

  /** A square for each member, in one go. Without `fill` or `selected`, that makes no difference. */
  #addUnits(
    context: CanvasRenderingContext2D,
    colour: string,
    border: number,
    fill: number | undefined,
    selected: boolean | undefined,
  ): void {
    const { frame } = this.#sim.playback;
    const kinds = this.#sim.info?.unit_kinds;
    const { selection } = this.#player;
    const scale = this.#scale;
    const px = this.#ratio;
    context.beginPath();
    for (let i = 0; i < frame.count; i++) {
      const its = this.#fills[i] ?? Fill.None;
      if (its === Fill.None || (fill !== undefined && its !== fill)) continue;
      if (selected !== undefined && selection.has(frame.unitIds[i] ?? -1) !== selected) continue;
      const radius = (kinds?.[kindIn(frame.packed[i] ?? 0)]?.radius_cm ?? 40) / 100;
      const side = Math.round((SMALLEST + PER_RADIUS * radius + 2 * border) * px);
      const x = Math.round((frame.x[i] ?? 0) * scale - side / 2);
      const z = Math.round((frame.z[i] ?? 0) * scale - side / 2);
      context.rect(x, z, side, side);
    }
    context.fillStyle = colour;
    context.fill();
  }

  #drawStructures(context: CanvasRenderingContext2D, bright: boolean): void {
    const structures = this.#player.structures.all;
    const scale = this.#scale;
    const px = this.#ratio;
    for (let i = 0; i < structures.length; i++) {
      const structure = structures[i];
      if (!structure) continue;
      const { finished, holder, owner, garrison } = structure;
      const struck = bright && holder === PLAYER && this.#isUnderFire(garrison);
      const side = Math.round(BUNKER * px);
      const x = Math.round(structure.x * scale - side / 2);
      const z = Math.round(structure.z * scale - side / 2);
      context.fillStyle = finished ? EDGE : team(owner);
      context.fillRect(x - px, z - px, side + 2 * px, side + 2 * px);
      if (struck) context.fillStyle = FILLS[Fill.Struck];
      else if (!finished) context.fillStyle = EDGE;
      else context.fillStyle = holder === undefined ? EMPTY : team(holder);
      context.fillRect(x, z, side, side);
    }
  }

  #isUnderFire(unit: number | undefined): boolean {
    const { frame } = this.#sim.playback;
    for (let i = 0; i < frame.count; i++) {
      if (frame.unitIds[i] === unit && this.#fire.has(frame.ids[i] ?? 0)) return true;
    }
    return false;
  }

  /** Outlines what the camera sees, and shows where orders have just been given. */
  #drawGlass(): void {
    const seen = this.#seen;
    const outlined = this.#outlined;
    const scale = this.#scale;
    const px = this.#ratio;
    const { live } = this.#view.commands;
    this.#view.footprint(seen);
    let moved = false;
    for (let i = 0; i < seen.length; i++) {
      // Written this way round because nothing has been outlined at first.
      if (!(Math.abs((seen[i] ?? 0) - (outlined[i] ?? 0)) * scale < 0.1)) moved = true;
    }
    if (!moved && !this.#pinged && live.length === 0) return;
    outlined.set(seen);
    this.#pinged = live.length > 0;

    const context = this.#glass;
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    context.beginPath();
    for (let i = 0; i < seen.length; i += 2) {
      context.lineTo((seen[i] ?? 0) * scale, (seen[i + 1] ?? 0) * scale);
    }
    context.closePath();
    context.lineJoin = "round";
    context.lineWidth = 3 * px;
    context.strokeStyle = "rgb(23 19 14 / 0.6)";
    context.stroke();
    context.lineWidth = 1.5 * px;
    context.strokeStyle = SELECTED;
    context.stroke();

    for (let i = 0; i < live.length; i++) {
      const ping = live[i];
      if (!ping) continue;
      const left = Math.max(0, 1 - ping.age / PING_SECONDS);
      const radius = (PING + (PING_AT_FIRST - PING) * left) * px;
      context.beginPath();
      context.arc(ping.x * scale, ping.z * scale, radius, 0, 2 * Math.PI);
      context.lineWidth = 2 * px;
      context.strokeStyle = ping.attack ? ALARM : SELECTED;
      context.stroke();
    }
  }
}
