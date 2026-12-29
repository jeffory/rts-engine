/**
 * The map in the corner: the ground, who is where, and what the camera sees. A
 * click moves the camera or gives the order that waits for a place, and a
 * right-click sends the selected units. Its place on the page and its frame are in
 * `sight.css`, and it fills whatever size it has there.
 */

import { type AlertLog, isGrave } from "./alerts/log.ts";
import { Again } from "./input/again.ts";
import type { CameraPlaces } from "./input/camera-places.ts";
import type { Aim } from "./input/command-input.ts";
import { keys } from "./keys.ts";
import type { PointView } from "./match/stand.ts";
import { Contours, paintGround } from "./minimap/ground.ts";
import { spotOn, UnitMarks } from "./minimap/marks.ts";
import { outline } from "./minimap/outline.ts";
import { drawBase, drawPoints } from "./minimap/points.ts";
import { paintVeil } from "./minimap/veil.ts";
import { PLAYER, type Player } from "./player.ts";
import { PING_SECONDS } from "./render/command-view.ts";
import type { View } from "./render/view.ts";
import { leftOf } from "./sight/last-seen.ts";
import type { SimClient } from "./sim/client.ts";
import type { Area } from "./terrain/field.ts";

/** On a screen of 60 Hz, units are drawn in every fourth frame. */
const REDRAW_MS = 60;
/** Of smoke. Quieter than the marks, and paler than ground that is seen. */
const SMOKE = "rgb(233 226 212 / 0.5)";
/** Twice this is how long it takes to blink once. */
const BLINK_MS = 250;
const MOST_PIXELS_RATIO = 2;

/** The colours of the sight, as in `sight.css`. */
const [LINE, AMBER, RED, DARK] = ["#f6f1e2", "#ffb52e", "#ff7146", "#0d0b06"] as const;

/** Sizes are in pixels of the page. Own units are round, vehicles are not. */
const SOLDIERS = 3.5;
const VEHICLE = { width: 9, height: 6 };
/** Enemies are arrowheads, so that their colour is not all that tells them apart. */
const ENEMY = { width: 11, height: 10 };
const BORDER = 2.2;
/** A building is never smaller than this, or nobody would see whose it is. */
const BUILDING = { width: 9, height: 7 };
/** A ring around whoever is under fire. */
const STRUCK = 7.5;
/** Half of the disc behind the letter of a saved view. */
const PLACE = 8.5;
/** Half of an alert, how thick its corners are, and how long those are. A ring fits inside. */
const ALERT = { half: 12, line: 2, corner: 6 };
/** An important one is a filled square on its point. */
const GRAVE = 8.5;
/** A new one draws the eye to it with a ring that opens, for so many seconds. */
const OPENING = { seconds: 1.2, radius: 30 };
/** Kept, as this is needed for every frame. */
const NO_DASHES: number[] = [];
/** An order is marked by a ring that closes in on the place. */
const [PING, PING_AT_FIRST] = [2, 9];

const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
] as const;

function layer(): CanvasRenderingContext2D {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) throw new Error("this browser cannot draw");
  return context;
}

/** An order that was given here. */
interface Sent {
  at: { x: number; z: number };
  aim: Aim;
  button: number;
  /** Who was selected. */
  version: number;
}

export class Minimap {
  readonly element = document.createElement("div");
  /** Only in a match: its points, and bases of the enemy that nobody has seen. */
  points: readonly PointView[] = [];
  bases: readonly { x: number; z: number }[] = [];
  readonly #view: View;
  readonly #sim: SimClient;
  readonly #player: Player;
  readonly #alerts: AlertLog;
  readonly #places: CameraPlaces["saved"];
  /** One pixel for each cell. Not on the page, as it is scaled. */
  readonly #ground = layer();
  #pixels = new ImageData(1, 1);
  /** The same for what is seen, and the version of that. */
  readonly #veil = layer();
  #veiled = new ImageData(1, 1);
  #veilVersion = -1;
  /** The ground with everybody on it. */
  readonly #field = layer();
  /** For making outlines, which are drawn on the field in one piece. */
  readonly #scratch = layer();
  /** On top of that, what has to keep up with the camera and the mouse. */
  readonly #glass = layer();
  /** Real pixels for each one of the page. */
  #ratio = 1;
  #next = 0;
  readonly #contours = new Contours();
  readonly #marks = new UnitMarks();
  /** What the camera sees, and what is drawn of it. */
  readonly #seen = new Float32Array(8);
  readonly #outlined = new Float32Array(8);
  #pinged = false;
  #pointed = false;
  readonly #sent = new Again<Sent>();
  /** Whether a click would give an order, as the mouse shows it. */
  #aiming = false;

  constructor(
    view: View,
    sim: SimClient,
    player: Player,
    alerts: AlertLog,
    places: CameraPlaces["saved"],
  ) {
    [this.#view, this.#sim, this.#player] = [view, sim, player];
    [this.#alerts, this.#places] = [alerts, places];
    const { element } = this;
    element.id = "minimap";
    element.setAttribute("role", "img");
    element.setAttribute("aria-label", "Map of the battlefield");
    element.append(this.#field.canvas, this.#glass.canvas);

    element.addEventListener("pointerdown", (event) => {
      const sent = this.#sentWith(event);
      if (event.button === 2) this.#send(event, "move", sent);
      if (event.button !== 0) return;
      const aim = sent?.aim ?? player.awaitsPlace;
      if (aim) {
        this.#send(event, aim, sent);
        return;
      }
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
    for (const area of this.#contours.update(ground, areas)) {
      const { x0, z0, x1, z1 } = area;
      paintGround(ground, this.#contours, area, this.#pixels.data);
      this.#ground.putImageData(this.#pixels, 0, 0, x0, z0, x1 - x0, z1 - z0);
    }
  }

  /** Call once per drawn frame, when the camera has moved. */
  frame(now: number): void {
    if (this.#view.ground.size === 0 || this.#field.canvas.width === 0) return;
    const aiming = this.#player.awaitsPlace !== undefined;
    if (aiming !== this.#aiming) {
      this.#aiming = aiming;
      this.element.classList.toggle("aiming", aiming);
    }
    if (now >= this.#next) {
      this.#next = now + REDRAW_MS;
      // In a pause nothing blinks, as nothing of the battle moves.
      const bright = this.#sim.pace.paused || Math.floor(now / BLINK_MS) % 2 === 0;
      this.#drawField(bright);
    }
    this.#drawGlass();
  }

  #spot({ clientX, clientY }: PointerEvent): { x: number; z: number } {
    const box = this.#field.canvas.getBoundingClientRect();
    return spotOn(box, clientX, clientY, this.#view.ground.size);
  }

  /** The order that was just given on the same place, to the same units and with this button. */
  #sentWith({ clientX, clientY, timeStamp, button }: PointerEvent): Sent | undefined {
    const sent = this.#sent.of({ x: clientX, y: clientY }, timeStamp);
    const same = sent?.button === button && sent.version === this.#player.selection.version;
    return same ? sent : undefined;
  }

  /** A second click on the same place lets each go as fast as it can. */
  #send(event: PointerEvent, aim: Aim, sent: Sent | undefined): void {
    const { clientX: x, clientY: y, button, shiftKey: queue, timeStamp } = event;
    const at = sent?.at ?? this.#spot(event);
    this.#player.send(at, { aim, queue, together: !sent });
    const { version } = this.#player.selection;
    this.#sent.note({ x, y }, timeStamp, { at, aim, button, version });
  }

  #look(event: PointerEvent): void {
    const { x, z } = this.#spot(event);
    this.#view.rig.moveTo(x, z);
  }

  #resize(): void {
    const { clientWidth: width, clientHeight: height } = this.#field.canvas;
    this.#ratio = Math.min(devicePixelRatio, MOST_PIXELS_RATIO);
    for (const { canvas } of [this.#field, this.#scratch, this.#glass]) {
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

  #drawField(bright: boolean): void {
    const context = this.#field;
    const { width, height } = context.canvas;
    context.clearRect(0, 0, width, height);
    context.drawImage(this.#ground.canvas, 0, 0, width, height);
    this.#drawVeil(context);
    this.#drawSmoke(context);
    context.lineJoin = "round";
    this.#drawPost(context, bright);
    this.#drawRanges(context);
    this.#drawStructures(context, bright);
    for (const base of this.bases) drawBase(context, base, this.#scale, this.#ratio);
    drawPoints(context, this.points, this.#scale, this.#ratio, bright);
    this.#drawPlaces(context);
    this.#drawLastSeen(context);
    this.#marks.gather(this.#sim.playback.frame, this.#player.roster.fire);
    this.#drawUnits(context, RED, false, false);
    this.#drawUnits(context, LINE, true, false);
    this.#drawUnits(context, AMBER, true, true);
    if (bright) this.#ringStruck(context);
    this.#drawAlerts(context);
  }

  #drawVeil(context: CanvasRenderingContext2D): void {
    const { foggy, settled, shown, size, version } = this.#view.terrain.seen;
    if (!foggy && settled) return;
    if (version !== this.#veilVersion) {
      this.#veilVersion = version;
      if (this.#veiled.width !== size) {
        this.#veiled = new ImageData(size, size);
        Object.assign(this.#veil.canvas, { width: size, height: size });
      }
      paintVeil(shown, this.#veiled.data);
      this.#veil.putImageData(this.#veiled, 0, 0);
    }
    context.drawImage(this.#veil.canvas, 0, 0, context.canvas.width, context.canvas.height);
  }

  /** As pale as on the battlefield, but below everything that is marked. */
  #drawSmoke(context: CanvasRenderingContext2D): void {
    context.beginPath();
    for (const { x, z, radius } of this.#view.smoke.clouds) {
      if (radius <= 0) continue;
      const [cx, cz, r] = [x * this.#scale, z * this.#scale, radius * this.#scale];
      context.moveTo(cx + r, cz);
      context.arc(cx, cz, r, 0, 2 * Math.PI);
    }
    // All at once, so that nothing shows where two of them overlap.
    context.fillStyle = SMOKE;
    context.fill();
  }

  /** Where enemies were before they went out of sight: arrowheads that are empty. */
  #drawLastSeen(context: CanvasRenderingContext2D): void {
    const { newest } = this.#sim.playback;
    const px = this.#ratio;
    const [half, up] = [(ENEMY.width / 2) * px, (ENEMY.height / 2) * px];
    for (const mark of newest?.marks ?? []) {
      const [x, z] = [mark.x * this.#scale, mark.z * this.#scale];
      context.globalAlpha = 0.4 + 0.6 * leftOf(mark, newest?.tick ?? 0);
      context.beginPath();
      context.moveTo(x, z + up);
      context.lineTo(x - half, z - up);
      context.lineTo(x + half, z - up);
      context.closePath();
      context.lineWidth = 3.4 * px;
      context.strokeStyle = DARK;
      context.stroke();
      context.lineWidth = 1.5 * px;
      context.strokeStyle = RED;
      context.stroke();
    }
    context.globalAlpha = 1;
  }

  /** The letter of the key at each saved view, below everybody who is there. */
  #drawPlaces(context: CanvasRenderingContext2D): void {
    const px = this.#ratio;
    context.font = `700 ${13 * px}px "D-DIN", sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "alphabetic";
    context.lineWidth = px;
    context.strokeStyle = LINE;
    for (const [view, place] of this.#places) {
      const [x, z] = this.#within(place, PLACE);
      // Without the disc an I would look like one of the lines of the ground.
      context.beginPath();
      context.arc(x, z, PLACE * px, 0, 2 * Math.PI);
      context.fillStyle = DARK;
      context.fill();
      context.stroke();
      context.fillStyle = LINE;
      context.fillText(keys.sign(view), x, z + 4.6 * px, 1.7 * PLACE * px);
    }
  }

  /** Where to draw a mark for a place, so that all of it is on the map. */
  #within({ x, z }: { x: number; z: number }, half: number): [x: number, z: number] {
    const edge = (half + 1) * this.#ratio;
    const { width, height } = this.#field.canvas;
    const keep = (at: number, size: number) => Math.min(size - edge, Math.max(edge, at));
    return [keep(x * this.#scale, width), keep(z * this.#scale, height)];
  }

  /** Four corners around the place, or a sign that nobody can miss. */
  #drawAlerts(context: CanvasRenderingContext2D): void {
    const px = this.#ratio;
    for (const alert of this.#alerts.shown) {
      const { kind, age } = alert;
      const [x, z] = this.#within(alert, ALERT.half);
      const grave = isGrave(kind);
      if (age < OPENING.seconds) {
        const share = age / OPENING.seconds;
        context.beginPath();
        context.arc(x, z, OPENING.radius * share * px, 0, 2 * Math.PI);
        context.lineWidth = 3 * (1 - share) * px;
        context.strokeStyle = grave ? RED : LINE;
        context.stroke();
      }
      context.beginPath();
      if (grave) {
        const half = GRAVE * px;
        context.moveTo(x, z - half);
        context.lineTo(x + half, z);
        context.lineTo(x, z + half);
        context.lineTo(x - half, z);
        context.closePath();
        this.#cut(context, RED);
        context.fillStyle = DARK;
        context.fillRect(x - px, z - 4.5 * px, 2 * px, 5.5 * px);
        context.fillRect(x - px, z + 2.2 * px, 2 * px, 2 * px);
        continue;
      }
      const [half, corner] = [ALERT.half * px, ALERT.corner * px];
      for (const [right, down] of CORNERS) {
        context.moveTo(x + right * half, z + down * (half - corner));
        context.lineTo(x + right * half, z + down * half);
        context.lineTo(x + right * (half - corner), z + down * half);
      }
      context.lineWidth = (ALERT.line + 2) * px;
      context.strokeStyle = DARK;
      context.stroke();
      context.lineWidth = ALERT.line * px;
      context.strokeStyle = LINE;
      context.stroke();
    }
  }

  /** How far the selected units can shoot, and how far after an order. */
  #drawRanges(context: CanvasRenderingContext2D): void {
    const { now, next } = this.#player.ranges;
    for (const reaches of [now, next]) {
      if (reaches.count === 0) continue;
      outline(this.#scratch, reaches, this.#scale, this.#ratio, AMBER);
      context.globalAlpha = reaches === now && next.count > 0 ? 0.4 : 0.85;
      context.drawImage(this.#scratch.canvas, 0, 0);
    }
    context.globalAlpha = 1;
  }

  /** A flag in a ring. */
  #drawPost(context: CanvasRenderingContext2D, bright: boolean): void {
    const { post, alarm } = this.#view.commands;
    if (!post) return;
    const px = this.#ratio;
    const [x, z] = [post.x * this.#scale, post.z * this.#scale];
    context.beginPath();
    context.arc(x, z, post.radius * this.#scale, 0, 2 * Math.PI);
    context.lineWidth = (alarm ? 4 : 1.2) * px;
    context.strokeStyle = alarm && bright ? RED : LINE;
    if (!alarm) context.setLineDash([2 * px, 2 * px]);
    context.stroke();
    context.setLineDash(NO_DASHES);

    context.beginPath();
    context.rect(x - 0.8 * px, z - 9 * px, 1.6 * px, 12 * px);
    context.moveTo(x + 0.8 * px, z - 9 * px);
    context.lineTo(x + 9 * px, z - 6.2 * px);
    context.lineTo(x + 0.8 * px, z - 3.4 * px);
    this.#cut(context, post.ours ? LINE : RED);
  }

  /** All of one colour in one go. */
  #drawUnits(
    context: CanvasRenderingContext2D,
    colour: string,
    own: boolean,
    selected: boolean,
  ): void {
    const { count, unit, kind, owner, x, z } = this.#marks;
    const kinds = this.#sim.info?.unit_kinds;
    const { selection } = this.#player;
    const scale = this.#scale;
    const px = this.#ratio;
    context.beginPath();
    for (let i = 0; i < count; i++) {
      if ((owner[i] === PLAYER) !== own) continue;
      if (own && selection.has(unit[i] ?? -1) !== selected) continue;
      const [atX, atZ] = [(x[i] ?? 0) * scale, (z[i] ?? 0) * scale];
      if (!own) {
        const [half, up] = [(ENEMY.width / 2) * px, (ENEMY.height / 2) * px];
        context.moveTo(atX, atZ + up);
        context.lineTo(atX - half, atZ - up);
        context.lineTo(atX + half, atZ - up);
        context.closePath();
      } else if (kinds?.[kind[i] ?? 0]?.members === 1) {
        const { width, height } = VEHICLE;
        context.rect(atX - (width / 2) * px, atZ - (height / 2) * px, width * px, height * px);
      } else {
        context.moveTo(atX + SOLDIERS * px, atZ);
        context.arc(atX, atZ, SOLDIERS * px, 0, 2 * Math.PI);
      }
    }
    this.#cut(context, colour);
  }

  /** Fills what has just been outlined, with a dark border around it. */
  #cut(context: CanvasRenderingContext2D, colour: string): void {
    context.lineWidth = BORDER * this.#ratio;
    context.strokeStyle = DARK;
    context.stroke();
    context.fillStyle = colour;
    context.fill();
  }

  #ringStruck(context: CanvasRenderingContext2D): void {
    const { count, owner, struck, x, z } = this.#marks;
    const radius = STRUCK * this.#ratio;
    context.beginPath();
    for (let i = 0; i < count; i++) {
      if (owner[i] !== PLAYER || struck[i] !== 1) continue;
      const [atX, atZ] = [(x[i] ?? 0) * this.#scale, (z[i] ?? 0) * this.#scale];
      context.moveTo(atX + radius, atZ);
      context.arc(atX, atZ, radius, 0, 2 * Math.PI);
    }
    context.lineWidth = 1.8 * this.#ratio;
    context.strokeStyle = RED;
    context.stroke();
  }

  /** Filled in the colour of whoever is inside. */
  #drawStructures(context: CanvasRenderingContext2D, bright: boolean): void {
    const structures = this.#player.structures.all;
    const { selection } = this.#player;
    const px = this.#ratio;
    const kinds = this.#sim.info?.structures;
    for (let i = 0; i < structures.length; i++) {
      const structure = structures[i];
      if (!structure) continue;
      const { finished, holder, owner, garrison, heading } = structure;
      const [x, z] = [structure.x * this.#scale, structure.z * this.#scale];
      const kind = kinds?.[structure.kind];
      // North is up. One that looks to the side lies on its side.
      const turned = Math.abs(Math.sin(heading)) > Math.SQRT1_2;
      const [w, d] = [kind?.width_cm ?? 0, kind?.depth_cm ?? 0];
      const [across, up] = turned ? [d, w] : [w, d];
      const width = Math.max(BUILDING.width * px, (across / 100) * this.#scale);
      const height = Math.max(BUILDING.height * px, (up / 100) * this.#scale);
      context.beginPath();
      context.rect(x - width / 2, z - height / 2, width, height);
      const chosen = garrison !== undefined && selection.has(garrison);
      const inside = holder === PLAYER ? (chosen ? AMBER : LINE) : RED;
      this.#cut(context, holder === undefined ? DARK : inside);
      if (holder === undefined) {
        context.lineWidth = 1.5 * px;
        context.strokeStyle = owner === PLAYER ? LINE : RED;
        if (!finished) context.setLineDash([2 * px, 1.5 * px]);
        context.stroke();
        context.setLineDash(NO_DASHES);
      }
      if (!bright || holder !== PLAYER || !this.#isUnderFire(garrison)) continue;
      context.beginPath();
      context.arc(x, z, (STRUCK + 1) * px, 0, 2 * Math.PI);
      context.lineWidth = 1.8 * px;
      context.strokeStyle = RED;
      context.stroke();
    }
  }

  #isUnderFire(unit: number | undefined): boolean {
    return unit !== undefined && this.#player.roster.units.get(unit)?.struck === true;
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
    context.lineWidth = 3.5 * px;
    context.strokeStyle = "rgb(0 0 0 / 0.6)";
    context.stroke();
    context.lineWidth = 1.3 * px;
    context.strokeStyle = LINE;
    context.stroke();

    for (let i = 0; i < live.length; i++) {
      const ping = live[i];
      if (!ping) continue;
      const left = Math.max(0, 1 - ping.age / PING_SECONDS);
      const radius = (PING + (PING_AT_FIRST - PING) * left) * px;
      context.beginPath();
      context.arc(ping.x * scale, ping.z * scale, radius, 0, 2 * Math.PI);
      context.lineWidth = 2 * px;
      context.strokeStyle = ping.attack ? RED : LINE;
      context.stroke();
    }
  }
}
