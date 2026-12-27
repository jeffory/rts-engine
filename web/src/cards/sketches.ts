/**
 * What the hand has to do for each order, as line drawings. Rings are clicks, and
 * amber is what the mouse does.
 */

import { keys } from "../keys.ts";
import type { OrderName } from "../sight/orders.ts";

const SQUAD =
  '<g class="solid"><circle cx="16" cy="66" r="4"/><circle cx="27" cy="72" r="4"/><circle cx="17" cy="79" r="4"/></g>';
const ring = (x: number, y: number): string =>
  `<g class="hand"><circle cx="${x}" cy="${y}" r="7"/><circle cx="${x}" cy="${y}" r="1.6" class="dot"/></g>`;
const words = (x: number, y: number, text: string, anchor = "middle"): string =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}">${escaped(text)}</text>`;
/** Beside the right edge, where the names of keys may be long. */
const last = (y: number, text: string): string => words(222, y, text, "end");

/** Keys can have signs on them that mean something in a drawing. */
const escaped = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Made whenever a card opens, because the player can change the keys. */
export const SKETCHES: Readonly<Record<OrderName, () => string>> = {
  move: () =>
    `${SQUAD}<path class="way" d="M38 68C80 50 110 44 150 42"/>${ring(166, 40)}` +
    words(166, 20, "Right-click"),
  attack: () =>
    `${SQUAD}<path class="way" d="M38 68C60 58 74 53 92 49"/>` +
    '<path class="way far" d="M112 45C130 42 140 41 156 40"/>' +
    '<path class="foe" d="M88 6h16l-8 13Z"/><path class="shot" d="M98 43 98 24M104 43l0-13"/>' +
    '<g class="solid"><circle cx="98" cy="49" r="3.4"/><circle cx="107" cy="48" r="3.4"/></g>' +
    `${ring(172, 40)}${last(20, `${keys.label("attack")}, then click`)}`,
  patrol: () =>
    `${SQUAD}<path class="way" d="M38 62C72 40 110 34 146 35"/><path d="m140 29 8 6-7 7"/>` +
    '<path class="way" d="M146 49C112 50 80 58 46 76"/><path d="m50 66-6 11 12 1"/>' +
    `${ring(166, 42)}${last(18, `${keys.label("patrol")}, then click`)}`,
  guard: () =>
    `${SQUAD}<path class="way far" d="M38 68 64 60"/>` +
    '<path class="wall" d="M92 42h34v22H92Z"/><path d="M126 53h24"/>' +
    '<g class="solid"><circle cx="76" cy="53" r="3.4"/><circle cx="84" cy="34" r="3.4"/><circle cx="84" cy="72" r="3.4"/><circle cx="106" cy="28" r="3.4"/><circle cx="106" cy="78" r="3.4"/></g>' +
    '<path class="foe" d="M128 4h16l-8 13Z"/><path class="shot" d="M112 24 126 16"/>' +
    `${ring(109, 53)}${last(94, `${keys.label("guard")}, then click`)}`,
  stop: () =>
    '<g class="solid"><circle cx="100" cy="48" r="4"/><circle cx="112" cy="54" r="4"/><circle cx="101" cy="61" r="4"/></g>' +
    '<path class="way far" d="M124 50C146 42 166 38 196 36"/><path class="cross" d="m148 34 16 14m0-14-16 14"/>' +
    words(82, 59, keys.label("stop"), "end"),
  back: () =>
    '<g class="solid"><circle cx="56" cy="30" r="4"/><circle cx="67" cy="36" r="4"/><circle cx="57" cy="43" r="4"/></g>' +
    '<path class="foe" d="M88 6h16l-8 13Z"/><path class="shot" d="M88 20 74 30M94 24 78 38"/>' +
    '<path class="way" d="M64 50C72 72 100 82 146 82"/><path d="m140 76 8 6-8 6"/>' +
    '<path class="wall" d="M10 97h204"/><g class="hand"><ellipse cx="172" cy="82" rx="20" ry="9"/></g>' +
    last(40, `${keys.label("fallBack")}: at once`) +
    last(58, `Shift+${keys.sign("fallBack")}: elsewhere`),
  trench: () =>
    '<path class="ditch" d="M22 62 88 40 152 58"/>' +
    `${ring(22, 62)}${ring(88, 40)}${ring(152, 58)}` +
    words(22, 84, "Click") +
    words(88, 20, "Click") +
    words(152, 82, "Click") +
    last(40, `then ${keys.label("dig")}`),
  structure: () =>
    '<path class="arc" d="M76 60 104 16A52 52 0 0 1 128 60Z" transform="rotate(-62 76 60)"/>' +
    '<path class="wall" d="M50 50h52v26H50Z"/>' +
    `${ring(76, 63)}<path class="drag" d="M76 54V20m-6 8 6-9 6 9"/>` +
    words(76, 94, "Press") +
    words(106, 20, "Drag", "start") +
    last(66, `${keys.label("bunker")} first`),
  smoke: () =>
    `${SQUAD}<path class="way far" d="M38 72H80"/>` +
    '<path class="cloud" d="M96 86a12 12 0 0 1-5-22 11 11 0 0 1 3-19 11 11 0 0 1 12-15 12 12 0 0 1 20 6 11 11 0 0 1 4 18 12 12 0 0 1-2 22c-2 7-8 10-14 10Z"/>' +
    '<path class="foe" d="M186 34h16l-8 13Z"/><path class="shot" d="M184 44 140 56M186 50 142 66"/>' +
    `${ring(110, 58)}<path class="drag" d="M119 58h22m-8-6 9 6-9 6"/>` +
    last(94, `${keys.label("smoke")}, then click`) +
    words(152, 24, "Drag"),
  grenade: () =>
    `${SQUAD}<path class="way" d="M34 58C70 14 124 10 160 50"/>` +
    '<path class="ditch" d="M130 66h76"/>' +
    '<g class="solid"><circle cx="150" cy="60" r="3.4"/><circle cx="184" cy="60" r="3.4"/></g>' +
    '<path class="shot" d="m176 34 5-8M188 44l9-4M154 38l-6-7"/>' +
    `${ring(168, 56)}${last(94, `${keys.label("fire")}, then click`)}`,
  fire: () =>
    `${SQUAD}<path class="solid" d="M92 44h12v36H92Z"/>` +
    '<path class="way" d="M34 58C60 4 132 2 164 48"/>' +
    '<path class="shot" d="m172 40 0-9M188 52l8-5M190 66l9 2M154 52l-6-4"/>' +
    `${ring(172, 62)}${last(94, `${keys.label("fire")}, then click`)}`,
};
