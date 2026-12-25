/** Small pictures for the page. They take the colour of the text around them. */

const SHAPES = {
  hammer:
    '<path d="M13.6 9.2 4 18.8a1.7 1.7 0 0 0 2.4 2.4L16 11.6Z"/>' +
    '<path d="M9.2 5.6 12 2.8c2.6-.6 5.4.2 7.4 2.2l.8 1.9 1.6.6 1.2 1.2-4.2 4.2-1.2-1.2-.6-1.6L14 7.1c-1.3-1.3-3-1.8-4.8-1.5Z"/>',
  spade:
    '<path d="m16.2 5.7 1.8 1.8-6.2 6.2-1.8-1.8Z"/>' +
    '<path d="m15.3 3.8 1.5-1.5a1.4 1.4 0 0 1 2 0l3.2 3.2a1.4 1.4 0 0 1 0 2l-1.5 1.5-1.4-1.4.6-.6-2.6-2.6-.6.6Z"/>' +
    '<path d="m7.4 9.7 7 7-3.3 3.3c-2 2-5.2 2.7-9.1 2-.7-3.9 0-7.1 2-9.1Z"/>',
  speaker:
    '<path d="M3 9.2h3.6L12 4.6v14.8l-5.4-4.6H3Z"/>' +
    '<path d="M14.4 8.3a5 5 0 0 1 0 7.4l1.2 1.3a6.8 6.8 0 0 0 0-10Z"/>' +
    '<path d="M17 5.4a9 9 0 0 1 0 13.2l1.2 1.3a10.8 10.8 0 0 0 0-15.8Z"/>',
  muted:
    '<path d="M3 9.2h3.6L12 4.6v14.8l-5.4-4.6H3Z"/>' +
    '<path d="m15 8.6 1.3-1.3 2.6 2.6 2.6-2.6 1.3 1.3-2.6 2.6 2.6 2.6-1.3 1.3-2.6-2.6-2.6 2.6-1.3-1.3 2.6-2.6Z"/>',
} as const;

export type IconName = keyof typeof SHAPES;

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = SHAPES[name];
  return svg;
}
