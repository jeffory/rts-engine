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
  move: '<path d="M2.5 21.5c.6-6.6 4.3-10.8 10.3-11.3V5.8l8.9 6.5-8.9 6.5v-4.5c-4.5.1-7.7 2.5-10.3 7.2Z"/>',
  attack:
    '<path d="M11 1.5h2v4.1a6.5 6.5 0 0 1 5.4 5.4h4.1v2h-4.1a6.5 6.5 0 0 1-5.4 5.4v4.1h-2v-4.1a6.5 6.5 0 0 1-5.4-5.4H1.5v-2h4.1A6.5 6.5 0 0 1 11 5.6Zm1 6a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Z" fill-rule="evenodd"/>' +
    '<circle cx="12" cy="12" r="1.9"/>',
  stop: '<path d="M6.700 12.600V5.400a1.250 1.250 0 0 1 2.500 0v5.300h1V3a1.250 1.250 0 0 1 2.500 0v7.700h1V3.900a1.250 1.250 0 0 1 2.500 0v7.300h1V6.700a1.200 1.200 0 0 1 2.400 0v8.500c0 4.300-2.700 7.200-6.700 7.200-3 0-5-1.300-6.500-4L3.100 13.700c-.9-1.600 1-2.900 2.200-1.600Z"/>',
  bunker:
    '<path d="M5.500 4.500h13L22.300 10H1.700Z"/>' +
    '<path d="M2.700 11.300h3.600v3.500h11.400v-3.500h3.600v3.500l2.100 5H.6l2.100-5Z"/>',
  flag: '<path d="M4 2h2v20H4Z"/>' + '<path d="M7 3.5c4-2 7 2 13.5 0v9c-6.5 2-9.5-2-13.5 0Z"/>',
  pause: '<path d="M5 3h5v18H5Zm9 0h5v18h-5Z"/>',
  menu: '<path d="M3 5h18v2.6H3Zm0 5.7h18v2.6H3Zm0 5.7h18V19H3Z"/>',
  pinned:
    '<path d="M12 7.900 19.500 2v4L12 11.900 4.500 6V2Z"/>' +
    '<path d="M12 13.300c4.500 0 7.200 2.200 7.500 5.700h3v2.800h-21V19h3c.3-3.500 3-5.700 7.500-5.700Z"/>',
  fire: '<path d="m12.300.900 1.900 6.500 5.900-3.500-3.300 6 6.300 1.700-6.300 2.200 3.500 6.200-6-3.500-2 6.600-2.100-6.500-5.900 3.300 3.200-6L.9 12.200l6.400-2-3.200-6 6 3.200Z"/>',
  idle: '<path fill-rule="evenodd" d="M4 1.500h16v2.600h-1.600c0 3.600-1.200 5.700-3.600 7.900 2.400 2.200 3.600 4.300 3.600 7.900H20v2.600H4v-2.600h1.600c0-3.600 1.200-5.700 3.600-7.900-2.400-2.200-3.600-4.300-3.600-7.900H4Zm4 2.600c.1 1 .3 1.800.6 2.500h6.800c.3-.7.500-1.500.6-2.500Zm4 9.500c-2.300 1.800-3.500 3.200-3.900 4.900l3.900-1.600 3.900 1.600c-.4-1.700-1.600-3.100-3.900-4.900Z"/>',
  mouse:
    '<path d="M12 1.5c4 0 6.7 2.8 6.7 7v7c0 4.2-2.7 7-6.7 7s-6.7-2.8-6.7-7v-7c0-4.2 2.7-7 6.7-7Zm-1 2.1c-2.3.4-3.7 2.2-3.7 4.9v1.3H11Zm-3.7 8.2v3.7c0 3.2 1.8 5 4.7 5s4.7-1.8 4.7-5v-3.7Z" fill-rule="evenodd"/>',
} as const;

export type IconName = keyof typeof SHAPES;

/** The same as lines that can be painted anywhere, 24 units wide and high. */
export function outline(name: IconName): string {
  return [...SHAPES[name].matchAll(/ d="([^"]+)"/g)].map(([, line]) => line).join(" ");
}

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = SHAPES[name];
  return svg;
}
