/**
 * Portraits and marks of the kinds of units, and pictures and marks of buildings.
 * Which unit has which is in `FACES`. Those of a building are named like it.
 * A portrait can be replaced by another file with the same name: all are equally
 * high, and their figures stand on the lower edge in the same scale.
 */

import { FACES } from "../render/unit-view.ts";
import { make } from "./dom.ts";

export const PORTRAITS = import.meta.glob<string>("./portraits/*.webp", {
  query: "?url",
  import: "default",
  eager: true,
});
export const BUILDINGS = import.meta.glob<string>("./buildings/*.webp", {
  query: "?url",
  import: "default",
  eager: true,
});
export const MARKS = import.meta.glob<string>("./marks/*.svg", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Kept, so that nothing has to be loaded in the middle of a battle. */
const loaded = new Map<string, HTMLImageElement>();

/** Resolves once all portraits can be shown at once. */
export async function loadPortraits(): Promise<void> {
  await Promise.all(
    Object.entries(PORTRAITS).map(([path, url]) => {
      const image = new Image();
      image.src = url;
      loaded.set(path, image);
      // A portrait that is missing must not keep anybody from playing.
      return image.decode().catch(() => console.error(`${url} could not be loaded`));
    }),
  );
}

export function portrait(kind: string): HTMLImageElement {
  const image = new Image();
  const { portrait: name = "", low } = FACES[kind] ?? {};
  const path = `./portraits/${name}.webp`;
  image.src = PORTRAITS[path] ?? "";
  // Its place is as wide as the picture before that has been drawn.
  const { naturalWidth = 0, naturalHeight = 0 } = loaded.get(path) ?? {};
  if (naturalHeight > 0) image.style.aspectRatio = `${naturalWidth} / ${naturalHeight}`;
  image.alt = "";
  image.draggable = false;
  image.className = `bust ${name}${low ? " low" : ""}`;
  return image;
}

/** Where the files of a building are, whose names have no underscores. */
const named = (kind: string): string => kind.replaceAll("_", "-");

/** Loaded when it is needed first, as only one is seen at a time. */
export function building(kind: string): HTMLImageElement {
  const image = new Image();
  image.src = BUILDINGS[`./buildings/${named(kind)}.webp`] ?? "";
  image.alt = "";
  image.draggable = false;
  return image;
}

/** A silhouette of a unit or a building, in the colour of the text around it. */
export function mark(kind: string): Element {
  const holder = document.createElement("template");
  const name = FACES[kind]?.mark ?? named(kind);
  holder.innerHTML = MARKS[`./marks/${name}.svg`] ?? "<svg></svg>";
  const svg = holder.content.firstElementChild as Element;
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  return svg;
}

/** The same, of which as much from below is bright as `--h` says of the part around it. */
export const filling = (kind: string): HTMLElement =>
  make("span", "filling", mark(kind), make("span", "bright", mark(kind)));
