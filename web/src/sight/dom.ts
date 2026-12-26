/** Making parts of the page, and changing them only when they really change. */

type Part = Node | string;

export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  ...parts: Part[]
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  if (className) made.className = className;
  made.append(...parts);
  return made;
}

export function makeButton(className: string, ...parts: Part[]): HTMLButtonElement {
  const button = make("button", className, ...parts);
  button.type = "button";
  return button;
}

/** Even the same text again would be a change to the page. */
export function write(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/** For whoever has the page read out to them. */
export function name(element: HTMLElement, text: string): void {
  if (element.getAttribute("aria-label") !== text) element.setAttribute("aria-label", text);
}

/** Shown when the mouse rests on it. */
export function explain(element: HTMLElement, text: string): void {
  if (element.title !== text) element.title = text;
}

/** A length in percent that the styles use. */
export function measure(element: HTMLElement, percent: number): void {
  const value = `${percent}%`;
  if (element.style.getPropertyValue("--h") !== value) element.style.setProperty("--h", value);
}

export function show(element: HTMLElement | SVGElement, on: boolean): void {
  if (element.hasAttribute("hidden") === on) element.toggleAttribute("hidden", !on);
}

export function press(button: HTMLElement, on: boolean): void {
  const value = String(on);
  if (button.getAttribute("aria-pressed") !== value) button.setAttribute("aria-pressed", value);
}
